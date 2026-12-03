FROM python:3.12-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    android-tools-adb \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY . .

ENV MITV_PANEL_PORT=8765
ENV MITV_DATA_DIR=/app/data

VOLUME ["/app/data"]
EXPOSE 8765

CMD ["python3", "server.py"]
