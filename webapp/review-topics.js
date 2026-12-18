/* Conservative phrase cues, not an aspect-sentiment model. Unclear clauses remain unassigned. */
const FEEDBACK_TOPICS = [
  { name: "Taste & freshness", words: "taste tasty delicious quality fresh stale cold salty spicy raw bland thanda jhal lobon স্বাদ সুস্বাদু ঠান্ডা বাসি নষ্ট কাঁচা লবণ ঝাল", action: "Check cooking, freshness and food temperature before dispatch." },
  { name: "Portion size", words: "quantity portion portions amount size poriman পরিমাণ", action: "Compare the portions being served with the menu description and photos." },
  { name: "Value for money", words: "price expensive money worth overpriced cost taka dam দাম টাকা", action: "Check whether the price and portion match what customers expect." },
  { name: "Delivery time", words: "delivery late slow delay delayed rider deri ডেলিভারি ডেলিভারী দেরি", action: "Check preparation and handover times; coordinate delivery issues with the provider." },
  { name: "Packaging", words: "packaging package packed packet leak leaking spilled polythene প্যাকেট প্যাকেজিং", action: "Check seals, containers and how food is secured for delivery." },
  { name: "Order accuracy", words: "missing wrong forgot incomplete ভুল", action: "Check each item and requested extra against the order before sealing the bag." },
  { name: "Service", words: "service staff rude behavior behaviour সার্ভিস ব্যবহার", action: "Read the complaint and check how the order or customer request was handled." },
];
const POSITIVE_CUES = new Set("good great excellent amazing delicious tasty fresh nice perfect generous sufficient enough reasonable affordable fast quick polite professional valo bhalo bhaloi moja mojadar osadharon ভালো ভাল দারুণ অসাধারণ মজা সুস্বাদু সুন্দর পর্যাপ্ত".split(" "));
const NEGATIVE_CUES = new Set("bad worst poor horrible terrible disgusting stale rotten cold raw burnt salty bland late slow delay delayed expensive overpriced small low less insufficient missing wrong rude leaking leak spilled baje kharap thanda kom deri বাজে খারাপ ঠান্ডা বাসি নষ্ট কাঁচা কম দেরি ভুল".split(" "));
const BEFORE_NEGATORS = new Set(["not", "no", "never", "isn't", "wasn't", "wasnt", "isnt", "don't", "didn't", "dont", "didnt"]);
const AFTER_NEGATORS = new Set(["na", "nai", "nei", "nah", "নয়", "নয়", "না", "নাই", "নেই"]);
const feedbackTokens = text => String(text || "").normalize("NFKC").toLocaleLowerCase().match(/[\p{L}\p{M}\p{N}]+(?:['’][\p{L}]+)?/gu) || [];

function extractReviewTopics(reviews) {
  const buckets = { praise: new Map(), concern: new Map() };
  reviews.forEach((review, index) => {
    const clauses = String(review.text || "").split(/[.!?;।\n]+|\b(?:but|however|although|kintu|tobe)\b|কিন্তু|তবে/iu);
    const recorded = new Set();
    clauses.forEach(clause => {
      const tokens = feedbackTokens(clause);
      // Low prices and small delivery times are not inherently complaints.
      if (tokens.some(t => ["low", "less", "kom", "কম", "small"].includes(t)) &&
          tokens.some(t => ["price", "cost", "dam", "দাম", "time"].includes(t)) &&
          !tokens.some(t => ["quantity", "portion", "amount", "size", "poriman", "পরিমাণ"].includes(t))) return;
      let positive = 0, negative = 0;
      tokens.forEach((word, i) => {
        let sign = POSITIVE_CUES.has(word) ? 1 : NEGATIVE_CUES.has(word) ? -1 : 0;
        if (!sign) return;
        // Avoid claiming a theme when idiomatic negation is ambiguous.
        if (tokens.slice(Math.max(0, i - 3), i).includes("only")) return;
        const before = tokens.slice(Math.max(0, i - 3), i);
        const after = tokens.slice(i + 1, i + 3);
        if (before.some(t => BEFORE_NEGATORS.has(t)) || after.some(t => AFTER_NEGATORS.has(t))) sign *= -1;
        if (sign > 0) positive++; else negative++;
      });
      // Neither bare keywords nor a mixed clause justify an aspect-level claim.
      const kind = positive && !negative ? "praise" : negative && !positive ? "concern" : null;
      if (!kind) return;
      FEEDBACK_TOPICS.forEach(topic => {
        if (!topic.words.split(" ").some(word => tokens.includes(word))) return;
        if (topic.name === "Service" && tokens.includes("delivery") && !tokens.some(t => ["rude", "staff", "behavior", "behaviour"].includes(t))) return;
        const key = `${kind}:${topic.name}`;
        if (recorded.has(key)) return;
        recorded.add(key);
        if (!buckets[kind].has(topic.name)) buckets[kind].set(topic.name, { ...topic, evidence: [] });
        buckets[kind].get(topic.name).evidence.push({ index, excerpt: clause.trim() });
      });
    });
  });
  const rank = map => [...map.values()].sort((a, b) => b.evidence.length - a.evidence.length || a.name.localeCompare(b.name));
  return { praise: rank(buckets.praise), concern: rank(buckets.concern) };
}
