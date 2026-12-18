"""Capstone C training library shared by every Phase 4.2 to 6.4 notebook.

One implementation of surface views, training objectives, adaptation families, the training loop and
evaluation, so that a configuration found by a search notebook behaves identically in a full run. Notebooks
embed this file verbatim, write it next to their outputs and import it; search workers import the same file.
"""
from __future__ import annotations

import copy
import hashlib
import json
import math
import os
import random
import time
from dataclasses import dataclass

import numpy as np
import torch
import torch.nn.functional as F
from torch import nn

K = 5
CLASS_ORDER = ["Very Bad", "Bad", "Neutral", "Good", "Very Good"]
EPS = 1e-7


def set_class_scheme(labels):
    """Switch the library to another ordered class scheme (for example the two-class auxiliary task).

    Every objective, metric and head reads the class count when it runs, so this must be called before a model is
    built or a batch is scored, and it stays in force for the rest of the process.
    """
    global K, CLASS_ORDER
    K, CLASS_ORDER = len(labels), list(labels)
    return K

# ============================================================================================ surface views
# Word lists and edit rules are the ones used by the robustness suite of the benchmark notebooks.
VOWELS = set("aeiou")
BANGLISH_VARIANTS = {"valo": "bhalo", "bhalo": "valo", "kharap": "kharab", "kharab": "kharap", "khub": "khubi",
                     "khubi": "khub", "onek": "onk", "moja": "mojaa", "mojar": "mojaar", "khabar": "khabaar",
                     "ekdom": "akdom", "beshi": "besi", "chilo": "silo", "silo": "chilo", "hoyeche": "hoise",
                     "hoise": "hoyeche", "baje": "baaje", "taka": "tk", "nai": "nei", "nei": "nai"}
ENGLISH_TO_BANGLISH = {"good": "bhalo", "bad": "kharap", "very": "khub", "food": "khabar", "tasty": "moja",
                       "delicious": "moja", "much": "onek", "taste": "shad", "price": "dam", "late": "deri",
                       "again": "abar", "cold": "thanda", "worst": "sobcheye baje", "nice": "sundor"}
ROMAN_TO_SCRIPT = {"bhalo": "ভালো", "valo": "ভালো",
                   "kharap": "খারাপ", "khabar": "খাবার",
                   "moja": "মজা", "khub": "খুব", "onek": "অনেক",
                   "ekdom": "একদম", "baje": "বাজে", "taka": "টাকা",
                   "dam": "দাম", "chilo": "ছিল", "na": "না",
                   "nai": "নাই"}
POSITIVE_WORDS = {"good", "great", "tasty", "delicious", "nice", "awesome", "excellent", "fresh", "perfect", "best",
                  "amazing", "yummy", "love", "loved", "fantastic", "superb", "bhalo", "valo", "moja", "joss"}
SENTIMENT_WORDS = POSITIVE_WORDS | {"bad", "worst", "cold", "late", "stale", "tasteless", "terrible", "awful", "poor",
                                    "horrible", "kharap", "baje", "faltu", "bekar"}
VIEW_FAMILIES = ("casing", "elongation", "spelling", "code_switch")


def seeded_rng(*parts) -> random.Random:
    digest = hashlib.sha256("|".join(str(p) for p in parts).encode("utf-8")).hexdigest()
    return random.Random(int(digest[:16], 16))


def _edit_words(text, rng, edit, eligible, rate):
    words = text.split()
    changed = False
    for i, word in enumerate(words):
        if eligible(word) and rng.random() < rate:
            new = edit(word, rng)
            changed |= new != word
            words[i] = new
    return " ".join(words) if changed else text


def _swap_inner(word, rng):
    j = rng.randrange(1, len(word) - 2)
    return word[:j] + word[j + 1] + word[j] + word[j + 2:]


def _delete_inner(word, rng):
    j = rng.randrange(1, len(word) - 1)
    return word[:j] + word[j + 1:]


def _drop_vowel(word, rng):
    positions = [i for i in range(1, len(word) - 1) if word[i] in VOWELS]
    if not positions:
        return word
    j = rng.choice(positions)
    return word[:j] + word[j + 1:]


def casing_view(text, rng, **_):
    mode = rng.choice(["upper", "title", "words"])
    if mode == "upper":
        return text.upper()
    if mode == "title":
        return " ".join(w[:1].upper() + w[1:] for w in text.split())
    words = text.split()
    chosen = [i for i in range(len(words)) if rng.random() < 0.3] or ([rng.randrange(len(words))] if words else [])
    return " ".join(w.upper() if i in chosen else w for i, w in enumerate(words))


def elongation_view(text, rng, max_repeat=3, **_):
    words = text.split()
    candidates = [i for i, w in enumerate(words) if w.lower() in SENTIMENT_WORDS and set(w.lower()) & VOWELS]
    if not candidates:
        candidates = [i for i, w in enumerate(words) if len(w) > 2 and set(w.lower()) & VOWELS]
    rng.shuffle(candidates)
    for i in candidates[:rng.choice([1, 2])]:
        word = words[i]
        j = max(k for k, c in enumerate(word.lower()) if c in VOWELS)
        words[i] = word[:j + 1] + word[j] * rng.randint(2, max(2, int(max_repeat))) + word[j + 1:]
    result = " ".join(words)
    if rng.random() < 0.5:
        result = result.rstrip() + rng.choice(["!!", "!!!", "??"])
    return result


def spelling_view(text, rng, rate=0.10, **_):
    edits = [(_swap_inner, lambda w: len(w) >= 4 and w.isalpha()),
             (_delete_inner, lambda w: len(w) >= 4 and w.isalpha()),
             (_drop_vowel, lambda w: len(w) >= 4 and w.isascii() and w.isalpha())]
    edit, eligible = rng.choice(edits)
    result = _edit_words(text, rng, edit, eligible, rate)
    if result == text:  # short reviews: force one edit on an eligible word when there is one
        words = text.split()
        candidates = [i for i, w in enumerate(words) if eligible(w)]
        if candidates:
            i = rng.choice(candidates)
            words[i] = edit(words[i], rng)
            result = " ".join(words)
    return result


def code_switch_view(text, rng, **_):
    mappings = [BANGLISH_VARIANTS, ENGLISH_TO_BANGLISH, ROMAN_TO_SCRIPT]
    rng.shuffle(mappings)
    words = text.split()
    for mapping in mappings:  # the first mapping that changes the review is used
        switched = [mapping.get(w.lower(), w) if rng.random() < 0.8 else w for w in words]
        if switched != words:
            return " ".join(switched)
    return text


VIEW_FUNCTIONS = {"casing": casing_view, "elongation": elongation_view, "spelling": spelling_view,
                  "code_switch": code_switch_view}


def make_view(text, rng, weights, params=None):
    """Draw one surface view of `text`. `weights` maps view family to a non-negative weight."""
    params = params or {}
    families = [f for f in VIEW_FAMILIES if weights.get(f, 0) > 0]
    if not families:
        return text, None
    probabilities = np.array([weights[f] for f in families], dtype=float)
    family = families[int(np.searchsorted(np.cumsum(probabilities / probabilities.sum()), rng.random(), side="right").clip(0, len(families) - 1))]
    view = VIEW_FUNCTIONS[family](text, rng, max_repeat=params.get("elongation_max_repeat", 3),
                                  rate=params.get("spelling_rate", 0.10))
    if view == text and family != "casing":
        family, view = "casing", casing_view(text, rng)
    return view, family


def inference_normalize(text):
    """Inference-time normalization used by ablation A12: lowercase and squeeze letters repeated 3+ times."""
    out, previous, count = [], "", 0
    for char in text.lower():
        count = count + 1 if char == previous else 1
        previous = char
        if not (char.isalpha() and count > 2):
            out.append(char)
    return "".join(out)


# ============================================================================================ objectives
def cumulative(p):
    return torch.cumsum(p, dim=-1)[..., :-1]


def w1_distance(p, q):
    """1-Wasserstein distance between two distributions on the ordered class scale."""
    return (cumulative(p) - cumulative(q)).abs().sum(dim=-1)


def symmetric_kl(p, q):
    p, q = p.clamp_min(EPS), q.clamp_min(EPS)
    return 0.5 * ((p * (p.log() - q.log())).sum(-1) + (q * (q.log() - p.log())).sum(-1))


def ordinal_probabilities_from_exceedance(exceed):
    """P(y=k) from exceedance probabilities P(y>k), k=0..K-2 (clipped and renormalized)."""
    ones = torch.ones_like(exceed[:, :1])
    zeros = torch.zeros_like(exceed[:, :1])
    upper = torch.cat([ones, exceed], dim=1)
    lower = torch.cat([exceed, zeros], dim=1)
    probs = (upper - lower).clamp_min(0.0)
    return probs / probs.sum(dim=1, keepdim=True).clamp_min(EPS)


def effective_number_weights(class_counts, beta):
    counts = np.asarray(class_counts, dtype=float)
    weights = (1.0 - beta) / (1.0 - np.power(beta, counts))
    weights = weights / (weights * counts).sum() * counts.sum()  # mean one over training examples
    return weights


@dataclass
class ObjectiveSpec:
    kind: str = "ce"
    params: dict = None
    consistency: dict = None       # {"type": "w1" | "kl", "lambda": float}
    views: dict = None             # {"mode": "replace" | "extra" | "pair", "probability": float, "weights": {...}, ...}

    @staticmethod
    def from_dict(spec):
        return ObjectiveSpec(spec.get("kind", "ce"), spec.get("params") or {}, spec.get("consistency"), spec.get("views"))


class Objective:
    """Training loss and probability mapping for one objective specification."""

    def __init__(self, spec: ObjectiveSpec, class_counts):
        self.spec = spec
        self.p = spec.params or {}
        counts = np.asarray(class_counts, dtype=float)
        self.class_counts = counts
        self.log_prior = torch.tensor(np.log(counts / counts.sum()), dtype=torch.float32)
        self.cb_weights = None
        if spec.kind == "cb":
            self.cb_weights = torch.tensor(effective_number_weights(counts, self.p.get("beta", 0.999)), dtype=torch.float32)
        if spec.kind == "ldam_drw":
            margins = 1.0 / np.power(counts, 0.25)
            self.margins = torch.tensor(margins / margins.max() * self.p.get("max_margin", 0.5), dtype=torch.float32)
            self.drw_weights = torch.tensor(effective_number_weights(counts, self.p.get("drw_beta", 0.999)), dtype=torch.float32)

    @property
    def head(self):
        return {"coral": "coral", "corn": "corn"}.get(self.spec.kind, "softmax")

    @property
    def output_dim(self):
        return K - 1 if self.head in {"coral", "corn"} else K

    def probabilities(self, outputs):
        if self.head == "coral":
            return ordinal_probabilities_from_exceedance(torch.sigmoid(outputs.float()))
        if self.head == "corn":
            return ordinal_probabilities_from_exceedance(torch.cumprod(torch.sigmoid(outputs.float()), dim=1))
        return F.softmax(outputs.float(), dim=-1)

    def task_loss(self, outputs, y, progress=0.0, weights=None):
        """Per-example supervised loss (before sample weighting and averaging)."""
        z = outputs.float()
        kind, p = self.spec.kind, self.p
        device = z.device
        if kind == "coral":
            levels = (y.unsqueeze(1) > torch.arange(K - 1, device=device).unsqueeze(0)).float()
            return F.binary_cross_entropy_with_logits(z, levels, reduction="none").sum(dim=1)
        if kind == "corn":
            losses = torch.zeros(len(y), device=device)
            for k in range(K - 1):
                mask = y >= k  # examples whose label exceeds k-1 enter task k
                if mask.any():
                    target = (y[mask] > k).float()
                    losses[mask] = losses[mask] + F.binary_cross_entropy_with_logits(z[mask, k], target, reduction="none")
            return losses
        if kind == "cdw":
            probs = F.softmax(z, dim=-1)
            distance = (torch.arange(K, device=device).unsqueeze(0) - y.unsqueeze(1)).abs().float()
            return -(torch.log((1 - probs).clamp_min(EPS)) * distance.pow(p.get("alpha", 1.0))).sum(dim=1)
        if kind == "sord":
            distance = (torch.arange(K, device=device).unsqueeze(0) - y.unsqueeze(1)).float()
            soft = F.softmax(-p.get("phi", 2.0) * distance.pow(2), dim=1)
            return -(soft * F.log_softmax(z, dim=-1)).sum(dim=1)
        if kind == "ce_emd":
            probs = F.softmax(z, dim=-1)
            onehot = F.one_hot(y, K).float()
            emd = (cumulative(probs) - cumulative(onehot)).pow(2).sum(dim=1)
            return F.cross_entropy(z, y, reduction="none") + p.get("mu", 1.0) * emd
        if kind == "cb":
            return F.cross_entropy(z, y, reduction="none") * self.cb_weights.to(device)[y]
        if kind == "la":
            return F.cross_entropy(z + p.get("tau", 1.0) * self.log_prior.to(device), y, reduction="none")
        if kind == "focal":
            log_probs = F.log_softmax(z, dim=-1).gather(1, y.unsqueeze(1)).squeeze(1)
            return -((1 - log_probs.exp()).pow(p.get("gamma", 2.0)) * log_probs)
        if kind == "ldam_drw":
            adjusted = z - F.one_hot(y, K).float() * self.margins.to(device)[y].unsqueeze(1)
            loss = F.cross_entropy(adjusted, y, reduction="none")
            if progress >= p.get("drw_start", 0.5):
                loss = loss * self.drw_weights.to(device)[y]
            return loss
        if kind == "owc":
            probs = F.softmax(z, dim=-1)
            onehot = F.one_hot(y, K).float()
            emd = (cumulative(probs) - cumulative(onehot)).pow(2).sum(dim=1)
            adjusted = z + p.get("tau", 1.0) * self.log_prior.to(device)
            return F.cross_entropy(adjusted, y, reduction="none") + p.get("lambda_o", 0.5) * emd
        return F.cross_entropy(z, y, reduction="none")

    def consistency_loss(self, clean_outputs, view_outputs):
        spec = self.spec.consistency
        if not spec:
            return None
        p, q = self.probabilities(clean_outputs), self.probabilities(view_outputs)
        distance = w1_distance(p, q) if spec.get("type", "w1") == "w1" else symmetric_kl(p, q)
        return spec.get("lambda", 1.0) * distance.mean()

    def loss(self, clean_outputs, y, progress=0.0, weights=None, view_outputs=None, view_mode=None):
        per_example = self.task_loss(clean_outputs, y, progress)
        if weights is not None:
            per_example = per_example * weights
        total = per_example.mean()
        if view_outputs is not None:
            if view_mode == "extra":
                view_task = self.task_loss(view_outputs, y, progress)
                if weights is not None:
                    view_task = view_task * weights
                total = 0.5 * (total + view_task.mean())
            consistency = self.consistency_loss(clean_outputs, view_outputs)
            if consistency is not None:
                total = total + consistency
        return total


# ============================================================================================ model
ARCHITECTURE_TARGETS = {  # DeBERTa-family encoders name their attention projections query_proj, key_proj, value_proj
    "qv": {"default": ["query", "value"], "deberta": ["query_proj", "value_proj"]},
    "qkvo": {"default": ["query", "key", "value", "attention.output.dense"],
             "deberta": ["query_proj", "key_proj", "value_proj", "attention.output.dense"]},
}


class SentimentModel(nn.Module):
    """Pretrained encoder with a classification head (first-token or mean pooling)."""

    def __init__(self, encoder, hidden_size, output_dim, head_kind="softmax", pooling="first", dropout=0.1,
                 head_hidden=None):
        super().__init__()
        self.encoder = encoder
        self.pooling = pooling
        self.head_kind = head_kind
        width = head_hidden or hidden_size
        self.dropout = nn.Dropout(dropout)
        self.dense = nn.Linear(hidden_size, width)
        if head_kind == "coral":
            self.coral_weight = nn.Linear(width, 1, bias=False)
            self.coral_bias = nn.Parameter(torch.zeros(output_dim))
        else:
            self.out = nn.Linear(width, output_dim)

    def forward(self, input_ids=None, attention_mask=None, token_type_ids=None, inputs_embeds=None, position_ids=None):
        # inputs_embeds and position_ids serve embedding-level attributions (integrated gradients).
        kwargs = {"attention_mask": attention_mask}
        if inputs_embeds is not None:
            kwargs["inputs_embeds"] = inputs_embeds
        else:
            kwargs["input_ids"] = input_ids
        for name, value in (("token_type_ids", token_type_ids), ("position_ids", position_ids)):
            if value is not None:
                kwargs[name] = value
        hidden = self.encoder(**kwargs).last_hidden_state
        if self.pooling == "mean":
            mask = attention_mask.unsqueeze(-1).to(hidden.dtype)
            pooled = (hidden * mask).sum(1) / mask.sum(1).clamp_min(1.0)
        else:
            pooled = hidden[:, 0]
        x = torch.tanh(self.dense(self.dropout(pooled)))
        x = self.dropout(x)
        if self.head_kind == "coral":
            return self.coral_weight(x) + self.coral_bias
        return self.out(x)


def count_parameters(model):
    total = sum(p.numel() for p in model.parameters())
    trainable = sum(p.numel() for p in model.parameters() if p.requires_grad)
    return int(total), int(trainable)


def build_model(checkpoint, revision, objective: Objective, adaptation: dict, pooling="first", init_dir=None,
                total_steps=None, hidden_dropout=None):
    """Create the encoder (base checkpoint or a task-adapted directory), the head and the adaptation family."""
    from transformers import AutoConfig, AutoModel
    source = init_dir or checkpoint
    kwargs = {} if init_dir else {"revision": revision}
    config = AutoConfig.from_pretrained(source, **kwargs)
    if hidden_dropout is not None:
        for name in ("hidden_dropout_prob", "attention_probs_dropout_prob"):
            if hasattr(config, name):
                setattr(config, name, float(hidden_dropout))
    encoder = AutoModel.from_pretrained(source, config=config, dtype=torch.float32, add_pooling_layer=False, **kwargs) \
        if config.model_type in {"xlm-roberta", "roberta", "bert", "electra"} and _accepts_pooling(config) \
        else AutoModel.from_pretrained(source, config=config, dtype=torch.float32, **kwargs)
    family = adaptation.get("family", "full")
    model_type = config.model_type
    if family in {"lora", "dora", "pissa", "loraplus", "adalora"}:
        encoder = _apply_peft(encoder, adaptation, model_type, total_steps)
    model = SentimentModel(encoder, config.hidden_size, objective.output_dim, objective.head, pooling,
                           dropout=getattr(config, "hidden_dropout_prob", 0.1), head_hidden=adaptation.get("head_hidden"))
    _freeze(model, adaptation, family)
    return model


def _accepts_pooling(config):
    return config.model_type in {"xlm-roberta", "roberta", "bert"}


def _targets(adaptation, model_type):
    choice = adaptation.get("targets", "qv")
    if choice == "all_linear":
        return "all-linear"
    table = ARCHITECTURE_TARGETS[choice]
    return table["deberta"] if model_type.startswith("deberta") else table["default"]


def _apply_peft(encoder, adaptation, model_type, total_steps):
    from peft import AdaLoraConfig, LoraConfig, get_peft_model
    family = adaptation["family"]
    targets = _targets(adaptation, model_type)
    if family == "adalora":
        target_r = int(adaptation.get("target_r", 8))
        steps = int(total_steps or 1000)
        config = AdaLoraConfig(target_r=target_r, init_r=int(round(1.5 * target_r)), lora_alpha=2 * target_r,
                               lora_dropout=float(adaptation.get("dropout", 0.0)), target_modules=targets,
                               tinit=int(steps * adaptation.get("tinit_fraction", 0.1)),
                               tfinal=int(steps * (1 - adaptation.get("tfinal_fraction", 0.3))), deltaT=10,
                               total_step=steps)
    else:
        r = int(adaptation.get("r", 8))
        config = LoraConfig(r=r, lora_alpha=int(adaptation.get("alpha", 2 * r)),
                            lora_dropout=float(adaptation.get("dropout", 0.0)), target_modules=targets, bias="none",
                            use_rslora=bool(adaptation.get("rslora", False)), use_dora=family == "dora",
                            init_lora_weights="pissa_niter_16" if family == "pissa" else True)
    return get_peft_model(encoder, config)


def _freeze(model, adaptation, family):
    encoder = model.encoder
    if family == "full":
        return
    if family in {"lora", "dora", "pissa", "loraplus", "adalora"}:
        return  # PEFT already froze the base encoder; the head stays trainable
    for parameter in encoder.parameters():
        parameter.requires_grad = False
    if family == "partial":
        layers = _encoder_layers(encoder)
        for layer in layers[-int(adaptation.get("top_k", 4)):]:
            for parameter in layer.parameters():
                parameter.requires_grad = True
    elif family == "bitfit":
        for name, parameter in encoder.named_parameters():
            if name.endswith("bias"):
                parameter.requires_grad = True


def _encoder_layers(encoder):
    for path in ("encoder.layer", "base_model.encoder.layer"):
        module = encoder
        try:
            for part in path.split("."):
                module = getattr(module, part)
            return list(module)
        except AttributeError:
            continue
    raise ValueError("Encoder layers not found")


def export_package(model, tokenizer, job, class_counts, folder, dtype=torch.float16, extra=None):
    """Save a self-contained model package: adapters merged, weights as safetensors, encoder configuration,
    tokenizer and a manifest with sha256 of every file. `load_package` rebuilds the model without downloads."""
    from pathlib import Path
    from safetensors.torch import save_file
    folder = Path(folder)
    folder.mkdir(parents=True, exist_ok=True)
    export = copy.deepcopy(model).cpu()
    if hasattr(export.encoder, "merge_and_unload"):
        export.encoder = export.encoder.merge_and_unload()
    state = {k: v.detach().to(dtype).clone().contiguous() for k, v in export.state_dict().items()}
    save_file(state, str(folder / "model.safetensors"))
    export.encoder.config.save_pretrained(folder)
    tokenizer.save_pretrained(folder)
    head_out = export.coral_bias.numel() if export.head_kind == "coral" else export.out.out_features
    spec = {"job": job, "class_counts": [float(c) for c in class_counts], "head_kind": export.head_kind,
            "pooling": export.pooling, "hidden_size": export.dense.in_features, "head_width": export.dense.out_features,
            "output_dim": int(head_out), "stored_dtype": str(dtype).replace("torch.", ""), **(extra or {})}
    (folder / "package_spec.json").write_text(json.dumps(spec, indent=2, default=str), encoding="utf-8")
    files = {}
    for path in sorted(folder.iterdir()):
        if path.is_file() and path.name != "manifest.json":
            digest = hashlib.sha256()
            with open(path, "rb") as handle:
                for block in iter(lambda: handle.read(1 << 20), b""):
                    digest.update(block)
            files[path.name] = digest.hexdigest()
    (folder / "manifest.json").write_text(json.dumps({"files": files, "format": "capstone-c model package"}, indent=2),
                                          encoding="utf-8")
    del export
    return files


def load_package(folder, device="cpu", dtype=torch.float32):
    """Rebuild a packaged model (see export_package); returns (model, tokenizer, objective, spec)."""
    from pathlib import Path
    from safetensors.torch import load_file
    from transformers import AutoConfig, AutoModel, AutoTokenizer
    folder = Path(folder)
    spec = json.loads((folder / "package_spec.json").read_text(encoding="utf-8"))
    config = AutoConfig.from_pretrained(folder)
    encoder = (AutoModel.from_config(config, add_pooling_layer=False) if _accepts_pooling(config)
               else AutoModel.from_config(config))
    model = SentimentModel(encoder, spec["hidden_size"], spec["output_dim"], spec["head_kind"], spec["pooling"],
                           dropout=getattr(config, "hidden_dropout_prob", 0.1), head_hidden=spec["head_width"])
    state = {k: v.to(dtype) for k, v in load_file(str(folder / "model.safetensors")).items()}
    missing, unexpected = model.load_state_dict(state, strict=False)
    if unexpected or [k for k in missing if not k.endswith("position_ids")]:
        raise RuntimeError(f"Package weights do not match the model: missing {missing[:5]}, unexpected {unexpected[:5]}")
    model = model.to(device=device, dtype=dtype).eval()
    tokenizer = AutoTokenizer.from_pretrained(folder)
    objective = Objective(ObjectiveSpec.from_dict(spec["job"]["objective"]), spec["class_counts"])
    return model, tokenizer, objective, spec


# ============================================================================================ optimization
def build_optimizer(model, adaptation, lr, weight_decay=0.01, layer_decay=1.0):
    """AdamW with no decay on biases and norms; layer-wise learning-rate decay for full fine-tuning; LoRA+."""
    family = adaptation.get("family", "full")
    if family == "loraplus":
        from peft.optimizers import create_loraplus_optimizer
        return create_loraplus_optimizer(model=model, optimizer_cls=torch.optim.AdamW, lr=lr,
                                         loraplus_lr_ratio=float(adaptation.get("loraplus_ratio", 16)),
                                         weight_decay=weight_decay)
    layers = []
    try:
        layers = _encoder_layers(model.encoder)
    except ValueError:
        pass
    depth = {}
    for index, layer in enumerate(layers):
        for parameter in layer.parameters():
            depth[id(parameter)] = index + 1
    groups = {}
    for name, parameter in model.named_parameters():
        if not parameter.requires_grad:
            continue
        no_decay = name.endswith("bias") or "LayerNorm" in name or "layer_norm" in name or parameter.ndim == 1
        if name.startswith("encoder") and family == "full" and layer_decay != 1.0:
            level = depth.get(id(parameter), 0)  # embeddings sit below the first layer
            scale = layer_decay ** (len(layers) + 1 - level)
        else:
            scale = 1.0
        groups.setdefault((round(scale, 8), no_decay), []).append(parameter)
    param_groups = [{"params": params, "lr": lr * scale, "weight_decay": 0.0 if no_decay else weight_decay}
                    for (scale, no_decay), params in groups.items()]
    return torch.optim.AdamW(param_groups, lr=lr)


def linear_schedule(optimizer, warmup_steps, total_steps):
    def factor(step):
        if step < warmup_steps:
            return (step + 1) / max(1, warmup_steps)
        return max(0.0, (total_steps - step) / max(1, total_steps - warmup_steps))
    return torch.optim.lr_scheduler.LambdaLR(optimizer, factor)


# ============================================================================================ batching
class Batcher:
    """Tokenizes clean reviews (and, when requested, one surface view per review) with dynamic padding."""

    def __init__(self, tokenizer, max_length, view_spec=None, seed=42):
        self.tokenizer = tokenizer
        self.max_length = int(max_length)
        self.view_spec = view_spec or {}
        self.seed = seed

    def encode(self, texts, device):
        batch = self.tokenizer(list(texts), truncation=True, max_length=self.max_length, padding=True,
                               return_tensors="pt")
        return {key: value.to(device) for key, value in batch.items()
                if key in {"input_ids", "attention_mask", "token_type_ids"}}

    def views(self, texts, ids, epoch, step):
        weights = self.view_spec.get("weights") or {f: 1.0 for f in VIEW_FAMILIES}
        out = []
        for text, sample_id in zip(texts, ids):
            rng = seeded_rng(self.seed, "view", sample_id, epoch, step)
            view, _ = make_view(text, rng, weights, self.view_spec)
            out.append(view)
        return out


def iterate_batches(n, batch_size, seed, epoch):
    order = np.random.default_rng([seed, epoch]).permutation(n)
    for start in range(0, n, batch_size):
        yield order[start:start + batch_size]


# ============================================================================================ evaluation
def macro_f1_from(y_true, y_pred):
    scores = []
    for c in range(K):
        tp = int(np.sum((y_pred == c) & (y_true == c)))
        fp = int(np.sum((y_pred == c) & (y_true != c)))
        fn = int(np.sum((y_pred != c) & (y_true == c)))
        scores.append(0.0 if tp == 0 else 2 * tp / (2 * tp + fp + fn))
    return float(np.mean(scores)), scores


def summarize(y_true, probs):
    y_true = np.asarray(y_true)
    y_pred = probs.argmax(axis=1)
    macro, per_class = macro_f1_from(y_true, y_pred)
    distance = np.abs(y_true - y_pred)
    nll = float(-np.log(np.clip(probs[np.arange(len(y_true)), y_true], 1e-12, 1.0)).mean()) if len(y_true) else float("nan")
    return {"macro_f1": macro, "accuracy": float((y_true == y_pred).mean()), "ordinal_mae": float(distance.mean()),
            "validation_loss": nll,
            "severe_error_rate": float((distance >= 2).mean()),
            **{"f1_" + CLASS_ORDER[c].lower().replace(" ", "_"): per_class[c] for c in range(K)}}


@torch.no_grad()
def predict(model, objective, batcher, texts, device, batch_size=128, amp_dtype=None, transform=None):
    model.eval()
    outputs = []
    for start in range(0, len(texts), batch_size):
        chunk = texts[start:start + batch_size]
        if transform is not None:
            chunk = [transform(t) for t in chunk]
        batch = batcher.encode(chunk, device)
        with torch.autocast(device.type, dtype=amp_dtype, enabled=amp_dtype is not None and device.type == "cuda"):
            logits = model(**batch)
        outputs.append(objective.probabilities(logits).float().cpu())
    return torch.cat(outputs).numpy() if outputs else np.zeros((0, K))


# ============================================================================================ training
class Pruned(Exception):
    """Raised by a report callback to stop an unpromising search trial."""


def set_seed(seed):
    random.seed(seed)
    np.random.seed(seed)
    torch.manual_seed(seed)
    if torch.cuda.is_available():
        torch.cuda.manual_seed_all(seed)


def _trainable_names(model):
    return {name for name, parameter in model.named_parameters() if parameter.requires_grad}


def _save_checkpoint(path, model, optimizer, scheduler, scaler, state):
    temporary = path + ".partial"
    names = _trainable_names(model)
    trainable = {k: v for k, v in model.state_dict().items() if k in names or not k.endswith(("weight", "bias"))}
    saved_state = {k: v for k, v in state.items() if k != "best_probs"}
    if saved_state.get("best_state"):
        # The selected weights are kept at half precision on disk; they are cast back when loaded.
        saved_state["best_state"] = {k: (v.half() if v.is_floating_point() else v)
                                     for k, v in saved_state["best_state"].items()}
    if os.path.exists(path):
        # Large encoders: when the disk cannot hold a second copy, the previous checkpoint goes first. A failure
        # during the write still leaves the previous session's saved output to continue from.
        import shutil
        if shutil.disk_usage(os.path.dirname(os.path.abspath(path))).free < 1.15 * os.path.getsize(path) + 2e9:
            os.remove(path)
    torch.save({"model": trainable, "optimizer": optimizer.state_dict(), "scheduler": scheduler.state_dict(),
                "scaler": scaler.state_dict(), "state": saved_state}, temporary)
    os.replace(temporary, path)


def train_job(job, data, device, report=None, deadline=None, checkpoint_path=None, keep_best_state=False,
              log=print, data_parallel=False):
    """Train one configuration and return its validation history.

    `job`: checkpoint, revision, init_dir, adaptation, objective, pooling, seed, rungs_per_epoch and optim
    (lr, weight_decay, warmup, batch_size, accumulation, layer_decay, grad_clip, epochs, patience, min_delta,
    hidden_dropout). `data`: tokenizer, max_length, class_counts, train_texts, train_labels, train_ids,
    optional train_weights, val_texts, val_labels.

    Validation Macro F1 is measured `rungs_per_epoch` times per epoch; `report(rung, metrics)` may raise Pruned.
    Early stopping counts evaluations without improvement (patience in epochs times rungs). With
    `checkpoint_path` the state is saved at every epoch end and restored when present; with `deadline` (epoch
    seconds) the loop stops at an epoch end when the next epoch would not finish, returning "resume_needed".
    With `data_parallel` and more than one visible GPU, every forward pass is split across the GPUs; the
    parameters, optimizer and checkpoints stay those of the single underlying model.
    """
    started = time.time()
    optim = job["optim"]
    seed = int(job.get("seed", 42))
    set_seed(seed)
    objective = Objective(ObjectiveSpec.from_dict(job["objective"]), data["class_counts"])
    view_spec = job["objective"].get("views") or {}
    batch_size = int(optim.get("batch_size", 32))
    accumulation = int(optim.get("accumulation", 1))
    n = len(data["train_texts"])
    steps_per_epoch = math.ceil(n / (batch_size * accumulation))
    max_epochs = int(optim.get("epochs", 3))
    total_steps = steps_per_epoch * max_epochs
    model = build_model(job["checkpoint"], job.get("revision"), objective, job.get("adaptation", {}),
                        pooling=job.get("pooling", "first"), init_dir=job.get("init_dir"), total_steps=total_steps,
                        hidden_dropout=optim.get("hidden_dropout")).to(device)
    total_params, trainable_params = count_parameters(model)
    forward = (nn.DataParallel(model) if data_parallel and device.type == "cuda" and torch.cuda.device_count() > 1
               else model)
    optimizer = build_optimizer(model, job.get("adaptation", {}), float(optim["lr"]),
                                float(optim.get("weight_decay", 0.01)), float(optim.get("layer_decay", 1.0)))
    scheduler = linear_schedule(optimizer, int(total_steps * float(optim.get("warmup", 0.1))), total_steps)
    amp_dtype = torch.float16 if device.type == "cuda" else None
    scaler = torch.amp.GradScaler("cuda", enabled=amp_dtype is not None)
    batcher = Batcher(data["tokenizer"], data["max_length"], view_spec, seed)
    rungs = int(job.get("rungs_per_epoch", 1))
    rung_steps = sorted({max(1, round(steps_per_epoch * (r + 1) / rungs)) for r in range(rungs)})
    patience = int(optim.get("patience", 3)) * len(rung_steps)
    min_delta = float(optim.get("min_delta", 1e-4))
    train_texts = data["train_texts"]
    train_y = torch.tensor(np.asarray(data["train_labels"]), dtype=torch.long)
    train_ids = list(data.get("train_ids") or [str(i) for i in range(n)])
    weights = (torch.tensor(np.asarray(data["train_weights"]), dtype=torch.float32)
               if data.get("train_weights") is not None else None)
    adalora = job.get("adaptation", {}).get("family") == "adalora"
    mode = view_spec.get("mode")
    # Optional cross-fitted distillation: soft targets come from teachers that never trained on the review.
    distill = job.get("distill") or {}
    soft_targets = (torch.tensor(np.asarray(data["train_soft"]), dtype=torch.float32)
                    if distill and data.get("train_soft") is not None else None)
    distill_alpha = float(distill.get("alpha", 0.5))
    distill_temperature = float(distill.get("temperature", 1.0))

    state = {"epoch": 0, "global_step": 0, "best": -1.0, "best_rung": None, "since_best": 0, "history": [],
             "rung_index": 0, "best_state": None}
    if checkpoint_path and os.path.exists(checkpoint_path):
        saved = torch.load(checkpoint_path, map_location="cpu", weights_only=False)
        model.load_state_dict(saved["model"], strict=False)
        optimizer.load_state_dict(saved["optimizer"])
        scheduler.load_state_dict(saved["scheduler"])
        scaler.load_state_dict(saved["scaler"])
        state.update(saved["state"])
        log(f"resumed at epoch {state['epoch']}")

    status = "complete"
    # A finished run (early stop or last epoch) never trains further when it is loaded again.
    for epoch in range(state["epoch"], state["epoch"] if state.get("finished") else max_epochs):
        epoch_started = time.time()
        model.train()
        step_in_epoch = 0
        loss_sum, loss_count = 0.0, 0
        optimizer.zero_grad(set_to_none=True)
        stop = False
        for batch_number, index in enumerate(iterate_batches(n, batch_size, seed, epoch)):
            texts = [train_texts[i] for i in index]
            ids = [train_ids[i] for i in index]
            y = train_y[index].to(device)
            w = weights[index].to(device) if weights is not None else None
            view_outputs = None
            with torch.autocast(device.type, dtype=amp_dtype, enabled=amp_dtype is not None):
                if mode == "replace":
                    probability = float(view_spec.get("probability", 0.3))
                    rng = seeded_rng(seed, "replace", epoch, batch_number)
                    swapped = batcher.views(texts, ids, epoch, batch_number)
                    texts = [v if rng.random() < probability else t for t, v in zip(texts, swapped)]
                    outputs = forward(**batcher.encode(texts, device))
                elif mode in {"pair", "extra"}:
                    views = batcher.views(texts, ids, epoch, batch_number)
                    both = forward(**batcher.encode(texts + views, device))
                    outputs, view_outputs = both[:len(texts)], both[len(texts):]
                else:
                    outputs = forward(**batcher.encode(texts, device))
            progress = (state["global_step"] + 1) / max(1, total_steps)
            loss = objective.loss(outputs, y, progress, w, view_outputs, mode)
            if soft_targets is not None:
                teacher = soft_targets[index].to(device)
                student = F.log_softmax(outputs.float() / distill_temperature, dim=-1)
                kd = (teacher * (torch.log(teacher.clamp_min(EPS)) - student)).sum(dim=1).mean()
                loss = (1.0 - distill_alpha) * loss + distill_alpha * kd * distill_temperature ** 2
            loss = loss / accumulation
            if not torch.isfinite(loss):
                raise FloatingPointError("non-finite training loss")
            scaler.scale(loss).backward()
            loss_sum, loss_count = loss_sum + float(loss.detach()) * accumulation, loss_count + 1
            if (batch_number + 1) % accumulation != 0:
                continue
            scaler.unscale_(optimizer)
            torch.nn.utils.clip_grad_norm_([p for p in model.parameters() if p.requires_grad],
                                           float(optim.get("grad_clip", 1.0)))
            scaler.step(optimizer)
            scaler.update()
            scheduler.step()
            if adalora:
                model.encoder.base_model.update_and_allocate(state["global_step"])
            optimizer.zero_grad(set_to_none=True)
            state["global_step"] += 1
            step_in_epoch += 1
            if step_in_epoch in rung_steps:
                probs = predict(forward, objective, batcher, data["val_texts"], device, amp_dtype=amp_dtype)
                metrics = summarize(data["val_labels"], probs)
                metrics.update(epoch=epoch + 1, step=state["global_step"], seconds=round(time.time() - started, 1),
                               train_loss=loss_sum / max(1, loss_count), learning_rate=float(scheduler.get_last_lr()[0]))
                loss_sum, loss_count = 0.0, 0
                state["history"].append(metrics)
                state["rung_index"] += 1
                if metrics["macro_f1"] > state["best"] + min_delta:
                    state.update(best=metrics["macro_f1"], best_rung=state["rung_index"], since_best=0)
                    if keep_best_state:
                        names = _trainable_names(model)
                        state["best_state"] = {k: v.detach().cpu().clone() for k, v in model.state_dict().items()
                                               if k in names}
                        state["best_probs"] = probs
                else:
                    state["since_best"] += 1
                if report is not None:
                    report(state["rung_index"], metrics)
                model.train()
                if state["since_best"] >= patience:
                    stop = True
                    break
        state["epoch"] = epoch + 1
        epoch_seconds = time.time() - epoch_started
        if checkpoint_path:
            _save_checkpoint(checkpoint_path, model, optimizer, scheduler, scaler, state)
        if stop:
            break
        if deadline is not None and epoch + 1 < max_epochs and time.time() + 1.2 * epoch_seconds > deadline:
            status = "resume_needed"
            break
    if status == "complete" and not state.get("finished"):
        state["finished"] = True
        if checkpoint_path:
            _save_checkpoint(checkpoint_path, model, optimizer, scheduler, scaler, state)
    peak = torch.cuda.max_memory_allocated(device) if device.type == "cuda" else None
    return {"status": status, "best_macro_f1": state["best"], "best_rung": state["best_rung"],
            "history": state["history"], "epochs_completed": state["epoch"], "total_parameters": total_params,
            "trainable_parameters": trainable_params, "seconds": round(time.time() - started, 1),
            "peak_gpu_bytes": peak, "model": model, "forward": forward, "gpus_used": (torch.cuda.device_count()
            if forward is not model else (1 if device.type == "cuda" else 0)), "objective": objective, "batcher": batcher,
            "best_state": state.get("best_state"), "best_probs": state.get("best_probs")}


# ============================================================================================ search workers
def suggest(trial, space):
    """Translate a JSON search space into Optuna suggestions. Entries: ["float", lo, hi, log], ["int", lo, hi],
    ["cat", [choices]], or a fixed value."""
    values = {}
    for name, rule in space.items():
        if isinstance(rule, list) and rule and rule[0] == "float":
            values[name] = trial.suggest_float(name, rule[1], rule[2], log=bool(rule[3]) if len(rule) > 3 else False)
        elif isinstance(rule, list) and rule and rule[0] == "int":
            values[name] = trial.suggest_int(name, rule[1], rule[2])
        elif isinstance(rule, list) and rule and rule[0] == "cat":
            values[name] = trial.suggest_categorical(name, rule[1])
        else:
            values[name] = rule
    return values


def materialize(base_job, values):
    """Apply suggested values (dotted keys such as 'adaptation.r' or 'optim.lr') to a copy of the base job."""
    job = copy.deepcopy(base_job)
    for dotted, value in values.items():
        target = job
        parts = dotted.split(".")
        for part in parts[:-1]:
            target = target.setdefault(part, {})
        target[parts[-1]] = value
    if "init" in job:
        # Initialization choice among named encoders (for example the original checkpoint or a task-adapted package).
        job["init_dir"] = (job.get("init_options") or {}).get(job["init"])
    optim = job.get("optim", {})
    if "lr_multiplier" in optim:
        optim["lr"] = float(optim["lr"]) * float(optim.pop("lr_multiplier"))
    adaptation = job.get("adaptation", {})
    if adaptation.get("alpha_rule") in {"r", "2r"} and "r" in adaptation:
        adaptation["alpha"] = adaptation["r"] * (2 if adaptation["alpha_rule"] == "2r" else 1)
    views = job.get("objective", {}).get("views") or {}
    raw = {f: views.pop("weight_" + f) for f in VIEW_FAMILIES if "weight_" + f in views}
    if raw:
        views["weights"] = raw if sum(raw.values()) > 0 else {f: 1.0 for f in VIEW_FAMILIES}
    return job


def load_tokenizer(source, revision=None, tokenizer_class=None):
    """Tokenizer of a checkpoint; some checkpoints need an explicit class that the automatic loader does not infer."""
    import transformers
    kwargs = {"revision": revision} if revision else {}
    if tokenizer_class and tokenizer_class != "AutoTokenizer":
        return getattr(transformers, tokenizer_class).from_pretrained(source, **kwargs)
    return transformers.AutoTokenizer.from_pretrained(source, **kwargs)


def journal_storage(path):
    """Optuna journal storage with an open-file lock (works on Linux and Windows without symlink rights)."""
    from optuna.storages import JournalStorage
    from optuna.storages.journal import JournalFileBackend, JournalFileOpenLock
    return JournalStorage(JournalFileBackend(path, lock_obj=JournalFileOpenLock(path)))


def _perturbation_drops(result, perturbed, device):
    """Macro F1 of the best weights on a fixed clean sample and on its perturbed copies (drop = perturbed - clean)."""
    model = result["model"]
    if result.get("best_state"):
        model.load_state_dict({k: v.to(device) for k, v in result["best_state"].items()}, strict=False)
    amp = torch.float16 if device.type == "cuda" else None
    labels = perturbed["labels"]
    clean = summarize(labels, predict(model, result["objective"], result["batcher"], perturbed["clean"], device, amp_dtype=amp))
    drops = {"clean_macro_f1": clean["macro_f1"]}
    for name, texts in perturbed["views"].items():
        view = summarize(labels, predict(model, result["objective"], result["batcher"], texts, device, amp_dtype=amp))
        drops[name + "_macro_f1"] = view["macro_f1"]
        drops[name + "_drop"] = view["macro_f1"] - clean["macro_f1"]
    return drops


def run_search_worker(spec_path, gpu_index):
    """Worker process: run the trials of every study in the spec on one GPU, sharing an Optuna journal."""
    os.environ["CUDA_VISIBLE_DEVICES"] = str(gpu_index)
    import optuna
    spec = json.loads(open(spec_path, encoding="utf-8").read())
    device = torch.device("cuda:0" if torch.cuda.is_available() else "cpu")
    cache = torch.load(spec["data_path"], weights_only=False)
    storage = journal_storage(spec["journal_path"])
    deadline = float(spec["deadline_epoch"])
    tokenizers = {}
    log_path = spec["log_path"].replace("{gpu}", str(gpu_index))
    optuna.logging.set_verbosity(optuna.logging.WARNING)

    def log(message):
        with open(log_path, "a", encoding="utf-8") as handle:
            handle.write(time.strftime("%H:%M:%S") + " " + str(message) + "\n")

    for study_spec in spec["studies"]:
        if time.time() > deadline:
            log("session budget reached before study " + study_spec["name"])
            break
        sampler = optuna.samplers.TPESampler(seed=int(study_spec.get("seed", 42)) + gpu_index, multivariate=True)
        pruner = (optuna.pruners.SuccessiveHalvingPruner(min_resource=1, reduction_factor=3)
                  if study_spec.get("prune", True) else optuna.pruners.NopPruner())
        study = optuna.create_study(study_name=study_spec["name"], storage=storage, direction="maximize",
                                    sampler=sampler, pruner=pruner, load_if_exists=True)
        if gpu_index == 0:
            for fixed in study_spec.get("enqueue", []):
                study.enqueue_trial(fixed, skip_if_exists=True)
        base = study_spec["base_job"]
        source = base.get("init_dir") or base["checkpoint"]
        if source not in tokenizers:
            tokenizers[source] = load_tokenizer(source, None if base.get("init_dir") else base.get("revision"),
                                                base.get("tokenizer_class"))
        data = {**cache[base.get("data_key", "default")], "tokenizer": tokenizers[source],
                "max_length": spec["max_length"][base["checkpoint"]]}

        budget = int(study_spec["trials"])
        estimate = float(study_spec.get("trial_seconds_estimate", 900))
        counted = (optuna.trial.TrialState.COMPLETE, optuna.trial.TrialState.PRUNED, optuna.trial.TrialState.RUNNING)
        while True:
            if sum(t.state in counted for t in study.get_trials(deepcopy=False)) >= budget:
                break
            trial = study.ask()
            ahead = [t for t in study.get_trials(deepcopy=False) if t.number < trial.number and t.state in counted]
            out_of_time = time.time() + estimate > deadline
            if len(ahead) >= budget or out_of_time:
                # A surplus trial (another worker took the last slot) or a trial that could not finish in this
                # session is closed without running; it never counts towards the budget.
                trial.set_user_attr("surplus", True)
                study.tell(trial, state=optuna.trial.TrialState.FAIL)
                if out_of_time:
                    log("session budget reached during study " + study_spec["name"])
                    return
                break
            job = materialize(base, suggest(trial, study_spec["space"]))
            trial.set_user_attr("job", job)

            def report(rung, metrics, trial=trial):
                trial.set_user_attr(f"rung_{rung}", metrics)
                trial.report(metrics["macro_f1"], rung)
                if study_spec.get("prune", True) and trial.should_prune():
                    raise Pruned()

            try:
                perturbed = data.get("perturbed") or {}
                result = train_job(job, data, device, report=report, log=log, keep_best_state=bool(perturbed))
                if perturbed:
                    trial.set_user_attr("perturbation", _perturbation_drops(result, perturbed, device))
            except Pruned:
                study.tell(trial, state=optuna.trial.TrialState.PRUNED)
                continue
            except (FloatingPointError, torch.cuda.OutOfMemoryError) as exc:
                trial.set_user_attr("error", f"{type(exc).__name__}: {exc}"[:500])
                study.tell(trial, state=optuna.trial.TrialState.FAIL)
                continue
            except BaseException:
                study.tell(trial, state=optuna.trial.TrialState.FAIL)
                raise
            finally:
                if torch.cuda.is_available():
                    torch.cuda.empty_cache()
            best = max(result["history"], key=lambda m: m["macro_f1"]) if result["history"] else {}
            for key in ["trainable_parameters", "total_parameters", "seconds", "peak_gpu_bytes", "epochs_completed"]:
                trial.set_user_attr(key, result[key])
            trial.set_user_attr("best_metrics", best)
            del result
            study.tell(trial, float(best.get("macro_f1", 0.0)))
        log(f"study {study_spec['name']} finished on worker {gpu_index}")


def run_training_worker(spec_path, gpu_index):
    """Worker process for multi-run notebooks (seed repeats, cross-validation folds): trains the jobs assigned to
    this device one after another, each with its own epoch-end checkpoint, and stores the best weights' class
    probabilities for every evaluation set of the job. A finished job leaves `done.json` and no checkpoint."""
    os.environ["CUDA_VISIBLE_DEVICES"] = str(gpu_index)
    from pathlib import Path
    spec = json.loads(open(spec_path, encoding="utf-8").read())
    device = torch.device("cuda:0" if torch.cuda.is_available() else "cpu")
    cache = torch.load(spec["data_path"], weights_only=False)
    deadline = float(spec["deadline_epoch"])
    amp = torch.float16 if device.type == "cuda" else None
    tokenizers = {}
    workers = int(spec.get("workers", 1))
    position = max(0, gpu_index)
    for index, entry in enumerate(spec["jobs"]):
        if index % workers != position % workers:
            continue
        folder = Path(entry["output"])
        folder.mkdir(parents=True, exist_ok=True)
        if (folder / "done.json").is_file():
            continue
        log_path = folder / "log.txt"

        def log(message, log_path=log_path):
            with open(log_path, "a", encoding="utf-8") as handle:
                handle.write(time.strftime("%H:%M:%S") + " " + str(message) + "\n")

        job = entry["job"]
        source = job.get("init_dir") or job["checkpoint"]
        if source not in tokenizers:
            tokenizers[source] = load_tokenizer(source, None if job.get("init_dir") else job.get("revision"),
                                                job.get("tokenizer_class"))
        data = {**cache[entry["data_key"]], "tokenizer": tokenizers[source], "max_length": spec["max_length"]}
        result = train_job(job, data, device, deadline=deadline, checkpoint_path=str(folder / "train_state.pt"),
                           keep_best_state=True, log=log)
        if result["status"] != "complete":
            log("session budget reached; the job continues in the next session")
            return
        model = result["model"]
        if result.get("best_state"):
            model.load_state_dict({k: v.to(device) for k, v in result["best_state"].items()}, strict=False)
        outputs = {}
        for name, texts in data.get("eval_sets", {}).items():
            outputs[name] = predict(model, result["objective"], result["batcher"], texts, device, amp_dtype=amp)
            np.save(folder / f"probs_{name}.npy", outputs[name].astype(np.float32))
        best = max(result["history"], key=lambda m: m["macro_f1"]) if result["history"] else {}
        record = {"job": entry["name"], "history": result["history"], "best": best,
                  "epochs_completed": result["epochs_completed"], "trainable_parameters": result["trainable_parameters"],
                  "seconds": result["seconds"], "peak_gpu_bytes": result["peak_gpu_bytes"]}
        with open(folder / "done.json.partial", "w", encoding="utf-8") as handle:
            json.dump(record, handle, default=float)
        os.replace(folder / "done.json.partial", folder / "done.json")
        (folder / "train_state.pt").unlink(missing_ok=True)
        del result, model
        if torch.cuda.is_available():
            torch.cuda.empty_cache()


@torch.no_grad()
def score_label_candidates(model, tokenizer, prompts, candidates, device):
    """Summed log-probability of each candidate continuation after each prompt (label scoring).

    The prompts are encoded once with left padding; every candidate then reuses the prompt's key-value cache, so a
    review costs one prompt pass plus one short pass over the candidate tokens. Returns an array (prompts, candidates).
    """
    tokenizer.padding_side = "left"
    encoded = tokenizer(list(prompts), return_tensors="pt", padding=True, add_special_tokens=False).to(device)
    mask = encoded["attention_mask"]
    positions = (mask.cumsum(-1) - 1).clamp(min=0)
    # Only the last prompt position needs logits; full-vocabulary logits for every position would not fit in memory.
    output = model(input_ids=encoded["input_ids"], attention_mask=mask, position_ids=positions, use_cache=True,
                   logits_to_keep=1)
    first = F.log_softmax(output.logits[:, -1].float(), dim=-1)
    ids = [tokenizer(c, add_special_tokens=False)["input_ids"] for c in candidates]
    k, batch = len(ids), len(prompts)
    scores = torch.stack([first[:, seq[0]] for seq in ids], dim=1)
    longest = max(len(seq) for seq in ids)
    if longest > 1:
        pad = tokenizer.pad_token_id if tokenizer.pad_token_id is not None else 0
        steps = torch.full((k, longest - 1), pad, dtype=torch.long, device=device)
        step_mask = torch.zeros((k, longest - 1), dtype=mask.dtype, device=device)
        for row, seq in enumerate(ids):
            if len(seq) > 1:
                steps[row, :len(seq) - 1] = torch.tensor(seq[:-1], device=device)
                step_mask[row, :len(seq) - 1] = 1
        cache = output.past_key_values
        cache.batch_repeat_interleave(k)
        tiled = steps.repeat(batch, 1)
        attention = torch.cat([mask.repeat_interleave(k, dim=0), step_mask.repeat(batch, 1)], dim=1)
        start = mask.sum(-1).repeat_interleave(k).unsqueeze(1)
        step_positions = start + torch.arange(longest - 1, device=device).unsqueeze(0)
        follow = model(input_ids=tiled, attention_mask=attention, position_ids=step_positions, past_key_values=cache)
        log_probs = F.log_softmax(follow.logits.float(), dim=-1).view(batch, k, longest - 1, -1)
        for row, seq in enumerate(ids):
            for t in range(1, len(seq)):
                scores[:, row] += log_probs[:, row, t - 1, seq[t]]
    return scores.cpu().numpy()


def run_llm_worker(spec_path, gpu_index):
    """Worker process of the instruction-LLM notebook: loads the model once (4-bit NF4 on a GPU) and label-scores the
    prompt shards assigned to it, saving one file per chunk so a later session skips finished chunks."""
    os.environ["CUDA_VISIBLE_DEVICES"] = str(gpu_index)
    from pathlib import Path
    from transformers import AutoModelForCausalLM, AutoTokenizer
    spec = json.loads(open(spec_path, encoding="utf-8").read())
    device = torch.device("cuda:0" if torch.cuda.is_available() else "cpu")
    tasks = json.loads(open(spec["prompts_path"], encoding="utf-8").read())
    out_dir = Path(spec["output_dir"])
    out_dir.mkdir(parents=True, exist_ok=True)
    workers, position = int(spec.get("workers", 1)), max(0, gpu_index)
    pending = []
    for task, prompts in tasks.items():
        for start in range(0, len(prompts), int(spec["chunk"])):
            if (start // int(spec["chunk"])) % workers == position % workers and not (out_dir / f"{task}__{start:06d}.npy").is_file():
                pending.append((task, start))
    if not pending:
        return
    kwargs = {"revision": spec["revision"]}
    if device.type == "cuda" and spec.get("four_bit", True):
        from transformers import BitsAndBytesConfig
        kwargs["quantization_config"] = BitsAndBytesConfig(load_in_4bit=True, bnb_4bit_quant_type="nf4",
                                                           bnb_4bit_compute_dtype=torch.float16, bnb_4bit_use_double_quant=True)
        kwargs["device_map"] = {"": 0}
    else:
        kwargs["dtype"] = torch.float32
    tokenizer = AutoTokenizer.from_pretrained(spec["model"], revision=spec["revision"])
    model = AutoModelForCausalLM.from_pretrained(spec["model"], **kwargs).eval()
    if device.type != "cuda":
        model = model.to(device)
    for task, start in pending:
        if time.time() > float(spec["deadline_epoch"]):
            return
        prompts = tasks[task][start:start + int(spec["chunk"])]
        started = time.time()
        rows = []
        for offset in range(0, len(prompts), int(spec["batch_size"])):
            rows.append(score_label_candidates(model, tokenizer, prompts[offset:offset + int(spec["batch_size"])],
                                               spec["candidates"], device))
        np.save(out_dir / f"{task}__{start:06d}.npy", np.concatenate(rows).astype(np.float32))
        with open(out_dir / f"timing_{position}.jsonl", "a", encoding="utf-8") as handle:
            handle.write(json.dumps({"task": task, "start": start, "reviews": len(prompts), "seconds": time.time() - started,
                                     "peak_gpu_bytes": torch.cuda.max_memory_allocated() if device.type == "cuda" else None}) + "\n")


if __name__ == "__main__":
    import sys
    if len(sys.argv) >= 4 and sys.argv[1] == "llm-worker":
        run_llm_worker(sys.argv[2], int(sys.argv[3]))
    if len(sys.argv) >= 4 and sys.argv[1] == "search-worker":
        run_search_worker(sys.argv[2], int(sys.argv[3]))
    elif len(sys.argv) >= 4 and sys.argv[1] == "training-worker":
        run_training_worker(sys.argv[2], int(sys.argv[3]))
