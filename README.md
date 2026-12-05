# CST Last-Mile Twin

Built for the **Cargo sous terrain case at START Hack Zurich 2026**.

We developed an interactive digital twin to optimise freight deliveries in Zurich. Our model compares traditional truck transport with underground freight transport and electric last-mile delivery.

## Results

Based on 15,100 pallets across 1,106 delivery sites, our model estimates:

- **84% fewer road kilometres**
- **90% lower CO₂ emissions**
- **CHF 36.6 million annual savings** before tunnel costs
- **CHF 12.6 million/km** maximum affordable tunnel investment (delta)

## Run locally

```bash
uv sync
uv run python -m cst.db
uv run uvicorn cst.api:app --port 8651
```

Open `http://localhost:8651`.

Results depend on modelling assumptions. The repository must remain private due to CST data confidentiality requirements.
