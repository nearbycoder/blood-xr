"""Paints the pictures that Nightwatch wears: python3 demos/nightwatch/pictures.py [name]. Needs numpy and Pillow."""
import os
import sys

import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def save(name, light, **options):
    """Linear light, 0 to 1, as a picture on a screen has it."""
    c = np.clip(light, 0, 1)
    c = np.where(c <= 0.0031308, c * 12.92, 1.055 * np.power(c, 1 / 2.4) - 0.055)
    Image.fromarray((c * 255 + 0.5).astype(np.uint8)).save(os.path.join(HERE, name), **options)


def glove():
    """From a bare fingertip at the left to the cuff at the right: skin, a hem with a seam, and leather."""
    x = np.linspace(0, 1, 256)[:, None]
    skin = np.array([0.50, 0.235, 0.150]) * (0.86 + 0.2 * smooth(0.0, 0.16, x)) + np.array([0.10, 0.0, 0.0]) * (1 - smooth(0.0, 0.12, x))
    leather = np.array([0.105, 0.038, 0.022])
    hide = leather * (0.85 + 0.9 * np.exp(-((x - 0.68) / 0.07) ** 2) + 0.35 * np.exp(-((x - 0.45) / 0.05) ** 2) - 0.25 * smooth(0.8, 1.0, x))
    c = np.where(x < 0.245, skin * (1 - 0.8 * smooth(0.19, 0.245, x)), hide)
    c = np.where((x >= 0.245) & (x < 0.315), np.array([0.21, 0.070, 0.034]), c)
    c = np.where((x >= 0.325) & (x < 0.340), leather * 0.25, c)
    save('glove.png', np.repeat(c[None], 4, 0))


PICTURES = {'glove': glove}
for name in sys.argv[1:] or PICTURES:
    PICTURES[name]()
