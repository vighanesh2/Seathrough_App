/**
 * Turn written math into something a TTS voice can say out loud.
 * Captions and the board stay as written; only speech goes through this.
 */
import {
  LATEX_SPOKEN,
  MATH_OPERATORS,
  speakCommaSeparatedMathList,
  speakMathLetters,
} from "@/lib/math/mathSpeechLexicon";

const NAMED_POWERS: Record<string, string> = {
  "0": "to the 0",
  "1": "to the 1",
  "2": "squared",
  "3": "cubed",
};

function unwrapBraced(
  input: string,
  start: number,
): { inner: string; end: number } | null {
  if (input[start] !== "{") return null;
  let depth = 0;
  for (let i = start; i < input.length; i += 1) {
    const ch = input[i]!;
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) {
        return { inner: input.slice(start + 1, i), end: i + 1 };
      }
    }
  }
  return null;
}

function speakPower(exp: string): string {
  const clean = exp.trim();
  if (NAMED_POWERS[clean]) return NAMED_POWERS[clean]!;
  if (/^-?\d+$/.test(clean)) {
    return `to the ${speakNumber(clean)}`;
  }
  return `to the ${clean}`;
}

function speakNumber(raw: string): string {
  if (raw.startsWith("-") && raw.length > 1) {
    return `negative ${raw.slice(1)}`;
  }
  return raw;
}

function wrapIfCompound(value: string): string {
  if (!value) return value;
  return /[+\-*/=]/.test(value) ? `(${value})` : value;
}

function speakLatex(input: string): string {
  let out = "";
  let i = 0;
  while (i < input.length) {
    const ch = input[i]!;

    if (ch === "\\") {
      const fracCmd = input.startsWith("\\dfrac", i)
        ? 6
        : input.startsWith("\\tfrac", i)
          ? 6
          : input.startsWith("\\frac", i)
            ? 5
            : 0;
      if (fracCmd) {
        const a = unwrapBraced(input, i + fracCmd);
        if (a) {
          const b = unwrapBraced(input, a.end);
          if (b) {
            const num = wrapIfCompound(speakLatex(a.inner).trim());
            const den = wrapIfCompound(speakLatex(b.inner).trim());
            out += ` ${num} over ${den} `;
            i = b.end;
            continue;
          }
        }
      }

      if (input.startsWith("\\sqrt", i)) {
        const after = i + 5;
        let end = after;
        if (input[after] === "[") {
          const close = input.indexOf("]", after);
          if (close >= 0) end = close + 1;
        }
        const braced = unwrapBraced(input, end);
        if (braced) {
          const inner = speakLatex(braced.inner).trim();
          const root =
            input[after] === "[" ? input.slice(after + 1, end - 1) : "";
          out +=
            root && root !== "2"
              ? `the ${root} root of ${inner}`
              : `the square root of ${inner}`;
          i = braced.end;
          continue;
        }
      }

      // \vec{v} → vector v
      if (input.startsWith("\\vec", i)) {
        const braced = unwrapBraced(input, i + 4);
        if (braced) {
          out += ` vector ${speakLatex(braced.inner).trim()} `;
          i = braced.end;
          continue;
        }
      }

      const textMatch = input
        .slice(i)
        .match(/^\\(text|mathrm|mathbf|textit|textrm|boldsymbol)\{/);
      if (textMatch) {
        const braced = unwrapBraced(input, i + textMatch[0].length - 1);
        if (braced) {
          out += speakLatex(braced.inner);
          i = braced.end;
          continue;
        }
      }

      const delim = input
        .slice(i)
        .match(/^\\(left|right|bigl|bigr|Bigl|Bigr|biggl|biggr)\s*/);
      if (delim) {
        i += delim[0].length;
        continue;
      }

      const named = input.slice(i).match(/^\\([a-zA-Z]+)/);
      if (named) {
        const name = named[1]!;
        if (LATEX_SPOKEN[name] != null) {
          out += `${LATEX_SPOKEN[name]} `;
        } else {
          out += `${name} `;
        }
        i += named[0].length;
        continue;
      }

      const esc = input[i + 1];
      if (esc && "{}%&#_$".includes(esc)) {
        out += esc;
        i += 2;
        continue;
      }
      // \, thin space
      if (esc === ",") {
        out += " ";
        i += 2;
        continue;
      }
      i += 1;
      continue;
    }

    if (ch === "^") {
      const braced = unwrapBraced(input, i + 1);
      if (braced) {
        out += ` ${speakPower(speakLatex(braced.inner))} `;
        i = braced.end;
        continue;
      }
      if (input[i + 1]) {
        out += ` ${speakPower(input[i + 1]!)} `;
        i += 2;
        continue;
      }
    }

    if (ch === "_") {
      const braced = unwrapBraced(input, i + 1);
      if (braced) {
        const sub = speakLatex(braced.inner).trim();
        out += sub === "0" ? " naught " : ` sub ${sub} `;
        i = braced.end;
        continue;
      }
      if (input[i + 1]) {
        const sub = input[i + 1]!;
        out += sub === "0" ? " naught " : ` sub ${sub} `;
        i += 2;
        continue;
      }
    }

    out += ch;
    i += 1;
  }
  return out;
}

function stripMathDelimiters(input: string): string {
  return input
    .replace(/\$\$([\s\S]*?)\$\$/g, " $1 ")
    .replace(/\$([^$]+?)\$/g, " $1 ")
    .replace(/\\\(([\s\S]*?)\\\)/g, " $1 ")
    .replace(/\\\[([\s\S]*?)\\\]/g, " $1 ");
}

/** Diagram and implication arrows. Must run before ">" becomes "greater than". */
function speakArrows(input: string): string {
  return input
    .replace(/<->|↔|⇔|⟷/g, " to ")
    .replace(/-->|==>|=>|->|→|⟶|⇒|➜|➔|➞|➡|⇨|↦/g, " to ")
    .replace(/<--|<-|←|⟵|⇐/g, " from ");
}

function speakMarks(input: string): string {
  let s = speakArrows(input);
  s = s.replace(/<=|≤/g, " less than or equal to ");
  s = s.replace(/>=|≥/g, " greater than or equal to ");
  // long_url, s3_key — not math subscripts. Leave x_1 and x_{i} for LaTeX.
  while (/([A-Za-z]{2,}|\d)_([A-Za-z]{2,})/.test(s)) {
    s = s.replace(/([A-Za-z]{2,}|\d)_([A-Za-z]{2,})/g, "$1 $2");
  }
  s = s.replace(/~/g, " about ");
  s = s.replace(/&/g, " and ");
  s = s.replace(/(\d)\s*ms\b/gi, "$1 milliseconds");
  s = s.replace(/(\d)\s*µs\b/g, "$1 microseconds");
  s = s.replace(/(\d+(?:\.\d+)?)M\b/g, "$1 million");
  s = s.replace(/(\d+(?:\.\d+)?)k\b/g, "$1 thousand");
  s = s.replace(/\bp(\d{2})\b/g, "p $1");
  s = s.replace(/\bI\/O\b/g, "I O");
  s = s.replace(
    /\b([A-Za-z]{2,})\/([A-Za-z]{2,})\b/g,
    (all, left: string, right: string) => {
      if (all.toLowerCase() === "and/or") return all;
      if (
        /^(day|days|sec|secs|second|seconds|min|mins|minute|minutes|hour|hours|user|users|request|requests)$/i.test(
          right,
        )
      ) {
        return `${left} per ${right}`;
      }
      return `${left} and ${right}`;
    },
  );
  return s;
}

/**
 * Lists, vectors, sets, absolute value, factorial — before generic paren stripping.
 */
function speakStructuredMath(input: string): string {
  let s = input;

  // 2×2 matrix written as [[1, 2], [3, 4]]
  s = s.replace(
    /\[\s*\[([^\[\]]+)\]\s*,\s*\[([^\[\]]+)\]\s*\]/g,
    (_, row1: string, row2: string) => {
      const a = speakCommaSeparatedMathList(row1, "list");
      const b = speakCommaSeparatedMathList(row2, "list");
      if (a && b) {
        return ` the matrix with row 1 ${a.trim()} and row 2 ${b.trim()} `;
      }
      return ` ${row1} ; ${row2} `;
    },
  );

  // Absolute value |x| or |x+1|
  s = s.replace(
    /(?<![\w/])\|([^|]{1,48})\|(?![\w/])/g,
    (_, inner: string) => ` the absolute value of ${inner} `,
  );

  // Vectors / coordinate lists: [1,2] → 1 comma 2
  s = s.replace(/\[([^\[\]]{1,100})\]/g, (all, inner: string) => {
    const spoken = speakCommaSeparatedMathList(inner, "list");
    if (spoken) return spoken;
    // Single entry like [x] — drop brackets
    const one = inner.trim();
    return one ? ` ${one} ` : " ";
  });

  // Sets {1, 2} — only when comma-separated math items
  s = s.replace(/\{([^{}]{1,80})\}/g, (all, inner: string) => {
    const spoken = speakCommaSeparatedMathList(inner, "set");
    if (spoken) return spoken;
    return all;
  });

  // Ordered pairs / tuples (1, 2) before we strip grouping parens
  s = s.replace(/\(([^()]{1,80},[^()]{1,80})\)/g, (all, inner: string) => {
    const spoken = speakCommaSeparatedMathList(inner, "pair");
    if (spoken) return spoken;
    return all;
  });

  // Factorial n! or 5!
  s = s.replace(/(\d+|\b[A-Za-z]\b)!/g, " $1 factorial ");

  // Percent
  s = s.replace(/(\d+(?:\.\d+)?)\s*%/g, " $1 percent ");

  return s;
}

function applyUnicodeOperators(input: string): string {
  let s = input;
  for (const [glyph, spoken] of Object.entries(MATH_OPERATORS)) {
    if (s.includes(glyph)) {
      s = s.split(glyph).join(spoken);
    }
  }
  // Physics-friendly compound glyphs
  s = s.replace(/μ₀|μ0/g, " mew naught ");
  s = s.replace(/ε₀|ε0|ϵ₀|ϵ0/g, " epsilon naught ");
  return s;
}

function speakAsciiMath(input: string): string {
  let s = speakMarks(input);
  s = speakStructuredMath(s);
  s = applyUnicodeOperators(s);

  // x^2, 3x^{2}, (x+1)^n — after LaTeX unwrap these are still around.
  s = s.replace(/\^\{([^{}]+)\}/g, (_, exp: string) => ` ${speakPower(exp)} `);
  s = s.replace(/\^(-?\d+|[A-Za-z])/g, (_, exp: string) => ` ${speakPower(exp)} `);

  s = s.replace(/_\{([^{}]+)\}/g, (_, sub: string) =>
    sub.trim() === "0" ? " naught " : ` sub ${sub} `,
  );
  s = s.replace(/_([A-Za-z0-9])/g, (_, sub: string) =>
    sub === "0" ? " naught " : ` sub ${sub} `,
  );

  // 1/2, (1/2), 3x/4 — skip word/word like and/or.
  s = s.replace(
    /(?<![A-Za-z]{2})(\d+(?:\.\d+)?|\([^()\/]{1,24}\)|\b[A-Za-z]\b)\s*\/\s*(\d+(?:\.\d+)?|\([^()\/]{1,24}\)|\b[A-Za-z]\b)(?![A-Za-z]{2})/g,
    "$1 over $2",
  );

  // 2x, 3y, 4π — a number stuck to a single-letter variable.
  s = s.replace(/(\d+(?:\.\d+)?)\s*([A-Za-zπθ])\b/g, "$1 $2");

  // q1, x2 → q sub 1 (charge q-1, indexed variables)
  s = s.replace(/\b([A-Za-z])(\d+)\b/g, "$1 sub $2");

  // 3(x+1) → 3 times (x+1). Only a lone letter, so "We (" stays put.
  s = s.replace(/(\d+(?:\.\d+)?)\s*\(/g, "$1 times (");
  s = s.replace(/\b([A-Za-z])\s*\(/g, "$1 times (");

  s = s.replace(
    /(\d|\b[A-Za-z]\b)\s*\*\s*(\d|\b[A-Za-z]\b)/g,
    "$1 times $2",
  );

  s = s.replace(/\+/g, " plus ");

  // Unary minus after = ( or + or the start — not "2x - 5".
  s = s.replace(
    /(^|[=(+*/×÷])\s*[-−](\d+(?:\.\d+)?)/g,
    (_, lead: string, n: string) => `${lead} negative ${n}`,
  );
  s = s.replace(
    /(?<=[\dπθ\)])\s*[-−–]\s*(?=[\dA-Za-zπθ\(]|negative)/g,
    " minus ",
  );
  s = s.replace(
    /(?<=[A-Za-z])\s+[-−–]\s+(?=[\dA-Za-zπθ\(]|negative)/g,
    " minus ",
  );
  s = s.replace(/(?<=\b[A-Za-z])[-−](?=\d)/g, " minus ");
  s = s.replace(/(?<=\b[A-Za-z])[-−](?=[A-Za-z]\b)/g, " minus ");

  s = s.replace(/=/g, " equals ");

  s = s.replace(/</g, " less than ");
  s = s.replace(/>/g, " greater than ");

  // Drop remaining grouping marks so the voice does not say "open parenthesis".
  s = s.replace(/[()]/g, " ");

  // Spell math letters for clearer TTS (x → ex), after operators are words.
  s = speakMathLetters(s);

  return s;
}

function tidySpoken(input: string): string {
  return input
    .replace(/\s+/g, " ")
    .replace(/\s+([,.!?;:])/g, "$1")
    .replace(/\bplus or minus\b/g, "plus or minus")
    .replace(/\bcomma comma\b/gi, "comma")
    .trim();
}

/**
 * Speakable form of a tutor line. Leaves ordinary English alone; expands
 * fractions, powers, lists, and operators so the voice does not spell symbols.
 */
export function mathToSpeech(input: string): string {
  let s = input.trim();
  if (!s) return s;

  while (s.includes("\\\\")) {
    s = s.replace(/\\\\/g, "\\");
  }

  s = speakMarks(s);
  s = stripMathDelimiters(s);
  s = speakLatex(s);
  s = speakAsciiMath(s);
  return tidySpoken(s);
}

export { MATH_SPEECH_TERM_CATEGORIES } from "@/lib/math/mathSpeechLexicon";
