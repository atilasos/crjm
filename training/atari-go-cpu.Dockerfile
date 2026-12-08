ARG BASE_IMAGE=crjm-atari-go-n6:calibration-b9d06f94
FROM ${BASE_IMAGE}
COPY common/ /workspace/training/common/
COPY atari_go/ /workspace/training/atari_go/
