"""Fast, cached inference for the final XLM-R refit used by the Ruchi prototype.

Speed-ups over calling the training library directly:
  * the model is loaded and warmed up once, in the background, when the server starts;
  * every forward pass runs under torch.inference_mode (no autograd graph);
  * texts are scored in length-sorted batches, so short reviews are not padded to the longest one;
  * predictions and word-occlusion explanations are cached per exact text (bounded LRU);
  * the model lock is held per batch only, so requests interleave instead of queueing behind a whole job;
  * on CPU-only machines the linear layers are int8-quantized (dynamic quantization) unless disabled.
"""
from __future__ import annotations

import os
import sys
import threading
import time
from collections import OrderedDict
from pathlib import Path

ROOT = Path(__file__).resolve().parent
MODEL_DIR = Path(os.environ.get("RUCHI_MODEL_DIR", r"D:\CapstoneC_Kaggle\best_models\final_xlmr_refit"))
MODEL_LIBRARY = ROOT.parent / "analysis" / "phase4_build" / "lib"
CPU_INT8 = os.environ.get("RUCHI_CPU_INT8", "1") != "0"
CACHE_SIZE = int(os.environ.get("RUCHI_CACHE_SIZE", "20000"))
PUNCT = ".,!?;:()[]{}\"'“”‘’…"


class _LRU:
    def __init__(self, size: int):
        self.size, self.data, self.lock = size, OrderedDict(), threading.Lock()

    def get(self, key):
        with self.lock:
            if key in self.data:
                self.data.move_to_end(key)
                return self.data[key]
        return None

    def put(self, key, value):
        with self.lock:
            self.data[key] = value
            self.data.move_to_end(key)
            while len(self.data) > self.size:
                self.data.popitem(last=False)


class SentimentEngine:
    def __init__(self):
        self._state: dict = {}
        self._load_lock = threading.Lock()
        self._model_lock = threading.Lock()
        self._ready = threading.Event()
        self._error: str | None = None
        self.load_seconds: float | None = None
        self.prob_cache = _LRU(CACHE_SIZE)
        self.explain_cache = _LRU(CACHE_SIZE // 4)

    # ------------------------------------------------------------------ loading
    def start_background_load(self) -> None:
        threading.Thread(target=self._safe_load, name="model-loader", daemon=True).start()

    def _safe_load(self) -> None:
        try:
            self.state()
        except Exception as exc:  # reported through status() and on the next request
            self._error = f"{type(exc).__name__}: {exc}"
            print(f"Model preload failed: {self._error}")

    def status(self) -> dict:
        state = self._state
        return {"ready": self._ready.is_set(), "error": self._error, "load_seconds": self.load_seconds,
                "device": str(state.get("device")) if state else None, "quantized": state.get("quantized") if state else None}

    def state(self) -> dict:
        if self._ready.is_set():
            return self._state
        with self._load_lock:
            if self._ready.is_set():
                return self._state
            started = time.perf_counter()
            if not MODEL_DIR.is_dir() or not MODEL_LIBRARY.is_dir():
                raise FileNotFoundError("The final XLM-R model package or project inference library is missing.")
            if str(MODEL_LIBRARY) not in sys.path:
                sys.path.insert(0, str(MODEL_LIBRARY))
            import capstone_c_lib as lib
            import torch

            device = torch.device("cuda:0" if torch.cuda.is_available() else "cpu")
            model, tokenizer, objective, spec = lib.load_package(MODEL_DIR, device=str(device))
            model.eval()
            quantized = False
            if device.type == "cpu" and CPU_INT8:
                model = torch.ao.quantization.quantize_dynamic(model, {torch.nn.Linear}, dtype=torch.qint8)
                quantized = True
            elif device.type == "cuda":
                model = model.half()
            contract = spec["inference_contract"]
            self._state = {
                "lib": lib, "torch": torch, "model": model, "objective": objective,
                "batcher": lib.Batcher(tokenizer, contract["max_sequence_length"]), "device": device,
                "classes": list(contract["class_order"]), "quantized": quantized,
                "batch_size": 64 if device.type == "cuda" else 16,
            }
            self._ready.set()
            self._error = None
            self._forward(["warm up the model", "khabar ta khub valo chilo"])
            self.load_seconds = round(time.perf_counter() - started, 2)
            print(f"Model ready on {device} in {self.load_seconds}s (int8: {quantized})")
            return self._state

    @property
    def classes(self) -> list[str]:
        return self.state()["classes"]

    # ------------------------------------------------------------------ scoring
    def _forward(self, texts: list[str]) -> list[list[float]]:
        """Score texts in length-sorted batches; returns probabilities in the input order."""
        s = self._state
        torch = s["torch"]
        order = sorted(range(len(texts)), key=lambda i: len(texts[i]))
        out: list[list[float] | None] = [None] * len(texts)
        size = s["batch_size"]
        for start in range(0, len(order), size):
            idx = order[start:start + size]
            chunk = [texts[i] for i in idx]
            with self._model_lock, torch.inference_mode():
                batch = s["batcher"].encode(chunk, s["device"])
                logits = s["model"](**batch)
                probs = s["objective"].probabilities(logits).float().cpu().tolist()
            for i, p in zip(idx, probs):
                out[i] = p
        return out  # type: ignore[return-value]

    def predict(self, texts: list[str]) -> list[list[float]]:
        self.state()
        results: list[list[float] | None] = [self.prob_cache.get(t) for t in texts]
        missing = sorted({t for t, r in zip(texts, results) if r is None})
        if missing:
            for text, probs in zip(missing, self._forward(missing)):
                self.prob_cache.put(text, probs)
            results = [self.prob_cache.get(t) for t in texts]
        return results  # type: ignore[return-value]

    def label(self, probs: list[float]) -> tuple[str, float]:
        index = max(range(len(probs)), key=probs.__getitem__)
        return self.classes[index], probs[index]

    # ------------------------------------------------------------------ explanations
    def explain(self, text: str, target: str, max_words: int = 8) -> dict:
        """Word-level leave-one-out occlusion for one review, cached per (text, target)."""
        key = (text, target, max_words)
        cached = self.explain_cache.get(key)
        if cached is not None:
            return cached
        classes = self.classes
        words = text.split()
        unique = [w for w in dict.fromkeys(word.strip(PUNCT) for word in words) if len(w) > 1][:max_words]
        variants, owners = [], []
        for word in unique:
            masked = " ".join(part for part in words if part.strip(PUNCT).casefold() != word.casefold())
            if masked.strip():
                variants.append(masked)
                owners.append(word)
        base = self.predict([text])[0][classes.index(target)]
        effects = []
        if variants:
            target_index = classes.index(target)
            for word, probs in zip(owners, self.predict(variants)):
                effects.append({"word": word, "effect": round(base - probs[target_index], 4)})
        effects.sort(key=lambda item: abs(item["effect"]), reverse=True)
        result = {"method": "word occlusion", "target": target, "words": effects[:max_words]}
        self.explain_cache.put(key, result)
        return result


ENGINE = SentimentEngine()
