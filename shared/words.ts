/** Amount in words, used on invoices ("Arrêtée la présente facture à la somme de …"). */

const FR_UNITS = ["zéro", "un", "deux", "trois", "quatre", "cinq", "six", "sept", "huit", "neuf", "dix", "onze", "douze", "treize", "quatorze", "quinze", "seize"];
const FR_TENS = ["", "dix", "vingt", "trente", "quarante", "cinquante", "soixante"];

function frBelow100(n: number): string {
  if (n <= 16) return FR_UNITS[n];
  if (n < 20) return `dix-${FR_UNITS[n - 10]}`;
  if (n < 70) {
    const t = Math.floor(n / 10);
    const u = n % 10;
    if (u === 0) return FR_TENS[t];
    if (u === 1) return `${FR_TENS[t]} et un`;
    return `${FR_TENS[t]}-${FR_UNITS[u]}`;
  }
  if (n < 80) {
    const r = n - 60;
    return r === 11 ? "soixante et onze" : `soixante-${frBelow100(r)}`;
  }
  const r = n - 80;
  if (r === 0) return "quatre-vingts";
  return `quatre-vingt-${frBelow100(r)}`;
}

function frBelow1000(n: number): string {
  const h = Math.floor(n / 100);
  const r = n % 100;
  let out = "";
  if (h === 1) out = "cent";
  else if (h > 1) out = `${FR_UNITS[h]} cent${r === 0 ? "s" : ""}`;
  if (r > 0) out = out ? `${out} ${frBelow100(r)}` : frBelow100(r);
  return out || "zéro";
}

export function frenchNumber(n: number): string {
  n = Math.floor(Math.abs(n));
  if (n === 0) return "zéro";
  const parts: string[] = [];
  const scales: [number, string, string][] = [
    [1_000_000_000, "milliard", "milliards"],
    [1_000_000, "million", "millions"],
  ];
  for (const [value, one, many] of scales) {
    const q = Math.floor(n / value);
    if (q > 0) {
      parts.push(`${frBelow1000(q)} ${q > 1 ? many : one}`);
      n %= value;
    }
  }
  const thousands = Math.floor(n / 1000);
  if (thousands > 0) {
    parts.push(thousands === 1 ? "mille" : `${frBelow1000(thousands).replace(/cents$/, "cent")} mille`);
    n %= 1000;
  }
  if (n > 0) parts.push(frBelow1000(n));
  return parts.join(" ");
}

const EN_UNITS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const EN_TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];

function enBelow1000(n: number): string {
  const h = Math.floor(n / 100);
  const r = n % 100;
  const parts: string[] = [];
  if (h) parts.push(`${EN_UNITS[h]} hundred`);
  if (r) parts.push(r < 20 ? EN_UNITS[r] : `${EN_TENS[Math.floor(r / 10)]}${r % 10 ? `-${EN_UNITS[r % 10]}` : ""}`);
  return parts.join(" and ");
}

export function englishNumber(n: number): string {
  n = Math.floor(Math.abs(n));
  if (n === 0) return "zero";
  const parts: string[] = [];
  for (const [value, name] of [
    [1_000_000_000, "billion"],
    [1_000_000, "million"],
    [1000, "thousand"],
  ] as [number, string][]) {
    const q = Math.floor(n / value);
    if (q) {
      parts.push(`${enBelow1000(q)} ${name}`);
      n %= value;
    }
  }
  if (n) parts.push(enBelow1000(n));
  return parts.join(" ");
}

const CURRENCY_WORDS: Record<string, { fr: [string, string]; en: [string, string] }> = {
  DZD: { fr: ["dinar algérien", "dinars algériens"], en: ["Algerian dinar", "Algerian dinars"] },
  EUR: { fr: ["euro", "euros"], en: ["euro", "euros"] },
  USD: { fr: ["dollar", "dollars"], en: ["dollar", "dollars"] },
};

export function amountInWords(minor: number, currency: string, locale: string): string {
  const units = Math.floor(Math.abs(minor) / 100);
  const cents = Math.abs(minor) % 100;
  const lang = locale === "en" ? "en" : "fr";
  const words = lang === "en" ? englishNumber : frenchNumber;
  const names = CURRENCY_WORDS[currency]?.[lang] ?? [currency, currency];
  let out = `${words(units)} ${units > 1 ? names[1] : names[0]}`;
  if (cents) out += lang === "en" ? ` and ${words(cents)} cents` : ` et ${words(cents)} centimes`;
  return out.charAt(0).toUpperCase() + out.slice(1);
}
