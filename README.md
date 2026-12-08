# Valuation Toolkit

One web app for the core valuation methods, all running off the same company financials: discounted cash flow, trading comparables, precedent transactions, leveraged buyout, and a football field chart that summarizes them.

Work in progress. The full README arrives with the first public release.

## Run it

```bash
npm install
npm run dev
```

Then open http://127.0.0.1:3000.

## Checks

```bash
npm run typecheck
npm run lint
npm test
npm run build
```

## Configuration

Copy `.env.example` to `.env.local` and fill in the values. With no keys set, the app runs in demo mode on saved data.

## Disclaimer

This is an educational tool. Nothing in it is investment advice.
