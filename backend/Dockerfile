FROM python:3.14-slim

ENV PYTHONPATH=/app/backend \
    PIP_NO_CACHE_DIR=1 \
    PYTHONUNBUFFERED=1

WORKDIR /app/backend

# Editable install on purpose: the catalog loader resolves its data
# directory relative to the source tree (four parents up from
# backend/app/modules/catalog/loader.py), which only lands on
# /app/catalog/services outside site-packages.
COPY backend/ /app/backend/
COPY catalog/ /app/catalog/
# Dependencies come from the hashed lock; the project itself has no hash to
# verify, so the editable install runs separately with --no-deps. What builds
# it is hashed too (build-requirements.lock) and used without pip's build
# isolation, which would fetch an unpinned, unhashed setuptools.
RUN pip install --require-hashes --no-cache-dir -r requirements.lock \
    && pip install --require-hashes --no-cache-dir -r build-requirements.lock \
    && pip install --no-deps --no-build-isolation -e .

RUN useradd --create-home --uid 10001 --shell /usr/sbin/nologin rinavi \
    && mkdir -p /data/vault \
    && chown -R rinavi:rinavi /data/vault

COPY backend/docker-entrypoint.sh /app/backend/docker-entrypoint.sh
RUN chmod +x /app/backend/docker-entrypoint.sh

USER rinavi

EXPOSE 8000

ENTRYPOINT ["/app/backend/docker-entrypoint.sh"]
