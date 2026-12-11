// A ULID (ulid/spec): 48 bits of milliseconds, then 80 random bits, in Crockford's base32. Made on this device for what
// it writes while offline, so a record's id is known before the hub hears of it. Within one millisecond each next one is
// one more than the last, so they still sort in the order they were made.
const B32 = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

let lastAt = -1;
let lastRand: number[] = [];

const randomDigits = (): number[] => {
  const b = new Uint8Array(16);
  globalThis.crypto.getRandomValues(b);
  return [...b].map((x) => x & 31);
};

export function ulid(now: number = Date.now()): string {
  let rand: number[];
  if (now <= lastAt && lastRand.length) {
    // the same millisecond (or a clock that stepped back): one more than the last
    rand = [...lastRand];
    for (let i = rand.length - 1; i >= 0; i--) { if (rand[i] < 31) { rand[i]++; break; } rand[i] = 0; }
    now = lastAt;
  } else rand = randomDigits();
  lastAt = now; lastRand = rand;
  let t = "";
  for (let i = 0, n = now; i < 10; i++, n = Math.floor(n / 32)) t = B32[n % 32] + t;
  return t + rand.map((d) => B32[d]).join("");
}
