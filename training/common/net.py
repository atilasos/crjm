"""Shared AlphaZero residual network architecture."""
from __future__ import annotations

import torch
import torch.nn as nn
import torch.nn.functional as F


class ResidualBlock(nn.Module):
    def __init__(self, channels: int):
        super().__init__()
        self.conv1 = nn.Conv2d(channels, channels, 3, padding=1, bias=False)
        self.bn1 = nn.BatchNorm2d(channels)
        self.conv2 = nn.Conv2d(channels, channels, 3, padding=1, bias=False)
        self.bn2 = nn.BatchNorm2d(channels)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return F.relu(self.bn2(self.conv2(F.relu(self.bn1(self.conv1(x))))) + x)


class AlphaZeroNet(nn.Module):
    def __init__(self, num_planes: int, num_cells: int, num_actions: int, channels: int = 64, blocks: int = 6):
        super().__init__()
        self.stem = nn.Sequential(nn.Conv2d(num_planes, channels, 3, padding=1, bias=False), nn.BatchNorm2d(channels), nn.ReLU(inplace=True))
        self.blocks = nn.Sequential(*[ResidualBlock(channels) for _ in range(blocks)])
        self.policy_conv = nn.Sequential(nn.Conv2d(channels, 2, 1, bias=False), nn.BatchNorm2d(2), nn.ReLU(inplace=True))
        self.policy_fc = nn.Linear(2 * num_cells, num_actions)
        self.value_conv = nn.Sequential(nn.Conv2d(channels, 1, 1, bias=False), nn.BatchNorm2d(1), nn.ReLU(inplace=True))
        self.value_fc = nn.Sequential(nn.Linear(num_cells, 64), nn.ReLU(inplace=True), nn.Linear(64, 1))

    def forward(self, x: torch.Tensor) -> tuple[torch.Tensor, torch.Tensor]:
        h = self.blocks(self.stem(x))
        return self.policy_fc(self.policy_conv(h).flatten(1)), torch.tanh(self.value_fc(self.value_conv(h).flatten(1))).squeeze(-1)


def num_params(net: nn.Module) -> int:
    return sum(p.numel() for p in net.parameters())
