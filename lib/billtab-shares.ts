export type PartyShares = Record<string, number>;

// Null preserves the equal split used by existing expenses and older clients.
export function validatePartyShares(value: unknown, parties: string[]): PartyShares | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid party shares.");
  const entries = Object.entries(value);
  if (!parties.length || new Set(parties).size !== parties.length || entries.length !== parties.length ||
    entries.some(([party, share]) => !parties.includes(party) || typeof share !== "number" || !Number.isFinite(share) || share < 0 || share > 1000000) ||
    !entries.some(([, share]) => Number(share) > 0)) {
    throw new Error("Enter shares from 0 to 1,000,000 for every selected party, with at least one positive share.");
  }
  return Object.fromEntries(entries) as PartyShares;
}

export function allocatePartyShares(amount: number, parties: string[], shares?: PartyShares | null): PartyShares {
  if (!parties.length) return {};
  if (!shares) return Object.fromEntries(parties.map((party) => [party, amount / parties.length]));
  const weights = parties.map((party) => shares[party] ?? 0);
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  if (!Number.isFinite(total) || total <= 0) return {};
  // Largest remainders keep the allocated cents equal to the expense total.
  const cents = Math.round(amount * 100);
  const raw = weights.map((weight) => cents * weight / total);
  const allocated = raw.map(Math.floor);
  const order = raw.map((value, index) => ({ index, remainder: value - allocated[index] }))
    .sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  const remainder = cents - allocated.reduce((sum, value) => sum + value, 0);
  for (let i = 0; i < remainder; i++) allocated[order[i].index]++;
  return Object.fromEntries(parties.map((party, index) => [party, allocated[index] / 100]));
}
