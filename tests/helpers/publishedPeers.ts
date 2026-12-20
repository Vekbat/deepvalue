// A company's own model uses companies. As a peer it keeps the last published
// entry when carried. The optional map is absent from carry-free JSON releases.
export function publishedPeers<T extends object>(file: { companies: T; carried?: Partial<T> }): T {
  return { ...file.companies, ...file.carried };
}
