ARG BASE_IMAGE=crjm-atari-go-n6:calibration-b9d06f94
FROM ${BASE_IMAGE}
COPY atari_go/serve.py /workspace/training/atari_go/serve.py
