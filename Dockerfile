# Python-only local validation image. No service is published or exposed.
FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app
COPY requirements-mesh.txt ./
RUN pip install --no-cache-dir -r requirements-mesh.txt
COPY mesh/ mesh/
COPY extension/explanations.js extension/
COPY tests/test_mesh*.py tests/
COPY docs/benchmarks/ docs/benchmarks/
COPY scripts/check-console.py scripts/check-load.py scripts/build-dashboard-preview.py scripts/dashboard-preview.js scripts/
USER 65532:65532
CMD ["sh", "-c", "python -m unittest discover -s tests -p 'test_mesh*.py' && python scripts/check-console.py && python scripts/check-load.py && python -m mesh.performance_lab"]
