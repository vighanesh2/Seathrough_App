/**
 * Spoken math lexicon for TTS (Smart Tutor / voice).
 * Captions and the board stay as written; only speech uses this.
 *
 * Catalog of terms we expand — keep in sync with mathToSpeech.
 */

/** Single-letter variable names Deepgram hears clearly. */
export const MATH_LETTER_NAMES: Record<string, string> = {
  a: "ay",
  b: "bee",
  c: "see",
  d: "dee",
  e: "ee",
  f: "eff",
  g: "jee",
  h: "aych",
  i: "eye",
  j: "jay",
  k: "kay",
  l: "ell",
  m: "em",
  n: "en",
  o: "oh",
  p: "pee",
  q: "cue",
  r: "ar",
  s: "ess",
  t: "tee",
  u: "you",
  v: "vee",
  w: "double-you",
  x: "ex",
  y: "why",
  z: "zee",
};

/** Unicode / ascii operators → spoken English. */
export const MATH_OPERATORS: Record<string, string> = {
  "½": "1 over 2",
  "⅓": "1 over 3",
  "⅔": "2 over 3",
  "¼": "1 over 4",
  "¾": "3 over 4",
  "⅕": "1 over 5",
  "⅖": "2 over 5",
  "⅗": "3 over 5",
  "⅘": "4 over 5",
  "⅙": "1 over 6",
  "⅚": "5 over 6",
  "⅛": "1 over 8",
  "⅜": "3 over 8",
  "⅝": "5 over 8",
  "⅞": "7 over 8",
  "²": " squared ",
  "³": " cubed ",
  "⁴": " to the 4 ",
  "⁵": " to the 5 ",
  "ⁿ": " to the n ",
  "√": " the square root of ",
  "∛": " the cube root of ",
  "∫": " the integral of ",
  "∬": " the double integral of ",
  "∭": " the triple integral of ",
  "∮": " the contour integral of ",
  "∑": " the sum of ",
  "∏": " the product of ",
  "∞": " infinity ",
  "∂": " partial ",
  "∇": " nabla ",
  "Δ": " delta ",
  "π": " pie ",
  "θ": " thay-tuh ",
  "φ": " fie ",
  "ϕ": " fie ",
  "μ": " mew ",
  "ε": " epsilon ",
  "ϵ": " epsilon ",
  "α": " alpha ",
  "β": " beta ",
  "γ": " gamma ",
  "δ": " delta ",
  "λ": " lambda ",
  "σ": " sigma ",
  "Σ": " sigma ",
  "ω": " omega ",
  "Ω": " omega ",
  "ρ": " rho ",
  "τ": " tau ",
  "ψ": " psi ",
  "Ψ": " psi ",
  "χ": " kye ",
  "η": " aytuh ",
  "ξ": " ksigh ",
  "ζ": " zaytuh ",
  "κ": " kappa ",
  "ν": " noo ",
  "₀": " naught ",
  "₁": " sub 1 ",
  "₂": " sub 2 ",
  "₃": " sub 3 ",
  "₄": " sub 4 ",
  "₅": " sub 5 ",
  "×": " times ",
  "·": " times ",
  "⋅": " times ",
  "∗": " times ",
  "÷": " divided by ",
  "±": " plus or minus ",
  "∓": " minus or plus ",
  "≠": " is not equal to ",
  "≈": " approximately ",
  "≅": " congruent to ",
  "≡": " identical to ",
  "≤": " less than or equal to ",
  "≥": " greater than or equal to ",
  "≪": " much less than ",
  "≫": " much greater than ",
  "∈": " is in ",
  "∉": " is not in ",
  "∋": " contains ",
  "⊂": " is a subset of ",
  "⊃": " is a superset of ",
  "⊆": " is a subset of or equal to ",
  "⊇": " is a superset of or equal to ",
  "∪": " union ",
  "∩": " intersection ",
  "∅": " the empty set ",
  "∀": " for all ",
  "∃": " there exists ",
  "∄": " there does not exist ",
  "∴": " therefore ",
  "∵": " because ",
  "⊥": " is perpendicular to ",
  "∥": " is parallel to ",
  "∠": " angle ",
  "△": " triangle ",
  "°": " degrees ",
  "′": " prime ",
  "″": " double prime ",
  "→": " goes to ",
  "←": " comes from ",
  "↔": " if and only if ",
  "⇒": " implies ",
  "⇐": " is implied by ",
  "⇔": " if and only if ",
  "↦": " maps to ",
  "…": " dot dot dot ",
  "⋯": " dot dot dot ",
  "⋮": " dot dot dot ",
};

/** LaTeX command name (without backslash) → spoken form. */
export const LATEX_SPOKEN: Record<string, string> = {
  lim: "the limit of",
  int: "the integral of",
  iint: "the double integral of",
  iiint: "the triple integral of",
  oint: "the contour integral of",
  sum: "the sum of",
  prod: "the product of",
  times: "times",
  div: "divided by",
  cdot: "times",
  cdots: "dot dot dot",
  ldots: "dot dot dot",
  dots: "dot dot dot",
  pm: "plus or minus",
  mp: "minus or plus",
  leq: "less than or equal to",
  geq: "greater than or equal to",
  neq: "is not equal to",
  approx: "approximately",
  cong: "congruent to",
  equiv: "identical to",
  infty: "infinity",
  rightarrow: "goes to",
  leftarrow: "comes from",
  Rightarrow: "implies",
  Leftrightarrow: "if and only if",
  to: "goes to",
  mapsto: "maps to",
  in: "is in",
  notin: "is not in",
  subset: "is a subset of",
  subseteq: "is a subset of or equal to",
  supset: "is a superset of",
  cup: "union",
  cap: "intersection",
  emptyset: "the empty set",
  varnothing: "the empty set",
  forall: "for all",
  exists: "there exists",
  nexists: "there does not exist",
  therefore: "therefore",
  because: "because",
  perp: "is perpendicular to",
  parallel: "is parallel to",
  angle: "angle",
  triangle: "triangle",
  vec: "vector",
  mathbf: "",
  mathrm: "",
  text: "",
  partial: "partial",
  nabla: "nabla",
  quad: " ",
  qquad: " ",
  // Greek
  alpha: "alpha",
  beta: "beta",
  gamma: "gamma",
  delta: "delta",
  Delta: "delta",
  epsilon: "epsilon",
  varepsilon: "epsilon",
  zeta: "zaytuh",
  eta: "aytuh",
  theta: "thay-tuh",
  vartheta: "thay-tuh",
  iota: "iota",
  kappa: "kappa",
  lambda: "lambda",
  mu: "mew",
  nu: "noo",
  xi: "ksigh",
  pi: "pie",
  rho: "rho",
  sigma: "sigma",
  Sigma: "sigma",
  tau: "tau",
  upsilon: "upsilon",
  phi: "fie",
  varphi: "fie",
  chi: "kye",
  psi: "psi",
  omega: "omega",
  Omega: "omega",
};

/**
 * Checklist of math speech categories this lexicon covers
 * (for docs / review — not used at runtime).
 */
export const MATH_SPEECH_TERM_CATEGORIES = [
  "numbers and signs (+ − = ≠ ≈ ≤ ≥ ±)",
  "fractions (1/2, ½, \\frac)",
  "powers (x^2, x², x^{n})",
  "roots (√, \\sqrt)",
  "products (2x, 3(x+1), × · *)",
  "lists and vectors ([1,2], [1, 2, 3])",
  "ordered pairs and tuples ((1,2))",
  "sets ({1,2})",
  "absolute value (|x|)",
  "factorial (n!)",
  "percent (50%)",
  "subscripts (x_1, ε₀)",
  "greek letters (π θ μ ε …)",
  "calculus (∫ ∑ ∂ ∇ lim)",
  "set theory (∈ ⊂ ∪ ∩ ∅ ∀ ∃)",
  "geometry (∠ △ ⊥ ∥ °)",
  "arrows and implications (→ ⇒ ↔)",
  "single-letter variables (x → ex)",
] as const;

const MATHY_ITEM =
  /^[-–−+]?\d+(?:\.\d+)?$|^[A-Za-zπθμ]$|^[-–−+]?\d*[A-Za-zπθμ]$|^[-–−+]?\d+(?:\.\d+)?[A-Za-zπθμ]?$/;

export function looksLikeMathListItem(item: string): boolean {
  const t = item.trim();
  if (!t || t.length > 24) return false;
  return MATHY_ITEM.test(t);
}

export function splitCommaList(inner: string): string[] {
  return inner
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
}

export function speakListItem(item: string): string {
  let t = item.trim();
  if (t.startsWith("-") || t.startsWith("−") || t.startsWith("–")) {
    t = `negative ${t.slice(1).trim()}`;
  }
  // 2x → 2 x before letter naming
  t = t.replace(/^(\d+(?:\.\d+)?)([A-Za-zπθμ])$/u, "$1 $2");
  t = t.replace(/\b([A-Z]|[b-z])\b/g, (ch) => {
    const key = ch.toLowerCase();
    return MATH_LETTER_NAMES[key] ?? ch;
  });
  return t;
}

/** Speak [a, b, c] / (a, b) / {a, b} interiors as "a comma b comma c". */
export function speakCommaSeparatedMathList(
  inner: string,
  kind: "list" | "pair" | "set",
): string | null {
  const items = splitCommaList(inner);
  if (items.length < 2) return null;
  if (!items.every(looksLikeMathListItem)) return null;
  const spoken = items.map(speakListItem).join(" comma ");
  if (kind === "set") return ` the set ${spoken} `;
  if (kind === "pair") return ` ${spoken} `;
  // vectors / coordinate lists
  return ` ${spoken} `;
}

/**
 * Spell single-letter math variables for TTS clarity.
 * Skips English article "a" and pronoun "I".
 */
export function speakMathLetters(input: string): string {
  // Spell math letters for TTS. Keep English article "a"; spell "A" as "ay".
  return input.replace(/\b([A-Z]|[b-z])\b/g, (ch) => {
    const key = ch.toLowerCase();
    return MATH_LETTER_NAMES[key] ?? ch;
  });
}
