# CST last-mile twin — local demo image.
# The image contains the CST data pack (built into data/cst.db). Keep it LOCAL: do not push it to a
# public registry; the data may only be used for the hackathon (see data/raw/cst_datapack/0_README.csv).
#
#   docker build -t cst-twin .
#   docker run --rm -p 8650:8650 cst-twin        # -> http://localhost:8650
FROM python:3.12-slim

COPY --from=ghcr.io/astral-sh/uv:0.11.7 /uv /bin/uv
ENV UV_LINK_MODE=copy UV_COMPILE_BYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app

# dependencies first (cached layer)
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project

COPY cst ./cst
COPY data/raw ./data/raw
# the model needs only the geodata and case files; the rest of web/ is copied after the slow
# pre-compute step, so frontend edits rebuild in seconds
COPY web/data ./web/data
RUN uv sync --frozen --no-dev \
 && uv run --no-dev python -m cst.db \
 && uv run --no-dev python -m cst.warm
COPY web ./web

EXPOSE 8650
CMD ["uv", "run", "--no-dev", "uvicorn", "cst.api:app", "--host", "0.0.0.0", "--port", "8650"]
