FROM python:3.12-slim
WORKDIR /app
RUN pip install --no-cache-dir requests beautifulsoup4 tzdata
COPY scripts ./scripts
COPY gamble/data.json ./gamble/data.json
COPY jra/data.json ./jra/data.json
ENV PYTHONUNBUFFERED=1
CMD ["python", "scripts/race_guide_v11_server.py"]
