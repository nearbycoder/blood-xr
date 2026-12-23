# Makes a solid out of one picture: the network that guesses the whole of a thing from its front, and the
# colours for the mesh that the engine makes of it. shaper.mjs starts it, in an environment and a sandbox
# of its own, and speaks JSON lines to it. Pictures are files made by strangers, so it has no network.
#
# The network is TripoSR (MIT licence, Tripo AI and Stability AI, https://github.com/VAST-AI-Research/TripoSR).
# This runs its published weights without the packages that its own code needs.
#
# A thing stands within RADIUS of the middle: x toward whoever took the picture, y to the right of it, z up.
import json
import sys
import time

import numpy as np
import torch
import torch.nn.functional as F
from PIL import Image

RADIUS = 0.87
# Where its density says "inside": ln(25) + 1, before the exponential it was trained with.
EDGE = 4.218876
PICTURE = 512
# How much of the picture's width the thing takes, as in the pictures it was trained on.
FILLS = 0.85
# The camera it was trained to see from: how far away, and how much it sees at a distance of 1.
AWAY, WIDE = 1.9, 0.3639702

device = torch.device('mps' if torch.backends.mps.is_available() else 'cuda' if torch.cuda.is_available() else 'cpu')
kind = torch.float32 if device.type == 'cpu' else torch.float16


def heads(x, n):
    return x.unflatten(-1, (n, -1)).transpose(1, 2)


class Net:
    def __init__(self, path):
        # `weights_only`: a file of numbers is not allowed to be a program.
        weights = torch.load(path, map_location='cpu', weights_only=True, mmap=True)
        self.w = {k: v.to(device, kind) for k, v in weights.items()}
        self.places = None

    def linear(self, x, name):
        return F.linear(x, self.w[f'{name}.weight'], self.w.get(f'{name}.bias'))

    def norm(self, x, name, eps):
        return F.layer_norm(x, x.shape[-1:], self.w[f'{name}.weight'], self.w[f'{name}.bias'], eps)

    def attend(self, x, to, names, n):
        q, k, v = (heads(self.linear(a, name), n) for a, name in zip((x, to, to), names))
        return self.linear(F.scaled_dot_product_attention(q, k, v).transpose(1, 2).flatten(2), names[3])

    def look(self, picture):
        """What is where in the picture: a vision transformer with squares of 16."""
        top = 'image_tokenizer.model'
        mean = torch.tensor([0.485, 0.456, 0.406], device=device).view(1, 3, 1, 1)
        spread = torch.tensor([0.229, 0.224, 0.225], device=device).view(1, 3, 1, 1)
        x = ((picture - mean) / spread).to(kind)
        x = F.conv2d(x, self.w[f'{top}.embeddings.patch_embeddings.projection.weight'], self.w[f'{top}.embeddings.patch_embeddings.projection.bias'], stride=16)
        n = x.shape[-1]
        x = torch.cat([self.w[f'{top}.embeddings.cls_token'], x.flatten(2).transpose(1, 2)], 1)
        if self.places is None:
            first, rest = self.w[f'{top}.embeddings.position_embeddings'].float().cpu().split([1, 196], 1)
            rest = F.interpolate(rest.transpose(1, 2).unflatten(2, (14, 14)), size=(n, n), mode='bicubic', align_corners=False)
            self.places = torch.cat([first, rest.flatten(2).transpose(1, 2)], 1).to(device, kind)
        x = x + self.places
        for i in range(12):
            l = f'{top}.encoder.layer.{i}'
            a = [f'{l}.attention.attention.{p}' for p in ('query', 'key', 'value')] + [f'{l}.attention.output.dense']
            h = self.norm(x, f'{l}.layernorm_before', 1e-12)
            x = x + self.attend(h, h, a, 12)
            h = self.norm(x, f'{l}.layernorm_after', 1e-12)
            x = x + self.linear(F.gelu(self.linear(h, f'{l}.intermediate.dense')), f'{l}.output.dense')
        return self.norm(x, f'{top}.layernorm', 1e-12)

    def planes(self, picture):
        """Three pictures of features, 64 across, that together say what is at any place."""
        seen = self.look(picture)
        start = self.w['tokenizer.embeddings'].transpose(0, 1).flatten(1)[None]
        x = F.group_norm(start, 32, self.w['backbone.norm.weight'], self.w['backbone.norm.bias'], 1e-6).transpose(1, 2)
        x = self.linear(x, 'backbone.proj_in')
        for i in range(16):
            b = f'backbone.transformer_blocks.{i}'
            for a, to in (('1', None), ('2', seen)):
                h = self.norm(x, f'{b}.norm{a}', 1e-5)
                x = x + self.attend(h, h if to is None else to, [f'{b}.attn{a}.{p}' for p in ('to_q', 'to_k', 'to_v', 'to_out.0')], 16)
            h, gate = self.linear(self.norm(x, f'{b}.norm3', 1e-5), f'{b}.ff.net.0.proj').chunk(2, -1)
            x = x + self.linear(h * F.gelu(gate), f'{b}.ff.net.2')
        x = self.linear(x, 'backbone.proj_out').transpose(1, 2) + start
        x = x.unflatten(2, (3, 32, 32)).transpose(1, 2)[0]
        return F.conv_transpose2d(x, self.w['post_processor.upsample.weight'], self.w['post_processor.upsample.bias'], stride=2)

    def ask(self, features):
        """Features of places, 120 for each, to how solid and which colour it is there."""
        for i in range(0, 18, 2):
            features = F.silu(self.linear(features, f'decoder.layers.{i}'))
        return self.linear(features, 'decoder.layers.18')

    def at(self, planes, places, chunk=1 << 19):
        """The same for a list of places anywhere."""
        out = []
        for p in places.split(chunk):
            p = (p / RADIUS).to(kind)
            uv = torch.stack((p[:, [0, 1]], p[:, [0, 2]], p[:, [1, 2]]))[:, None]
            out.append(self.ask(F.grid_sample(planes, uv, mode='bilinear', align_corners=False)[:, :, 0].flatten(0, 1).T))
        return torch.cat(out)

    def field(self, planes, n):
        """How solid it is at n x n x n places, above 0 inside. Indexed z, y, x.

        A place's features come from three planes, and the first layer of the network only adds them up. So
        that layer is worked out once for each plane instead of for each place."""
        line = torch.linspace(-1, 1, n, device=device, dtype=torch.float32)
        v, u = torch.meshgrid(line, line, indexing='ij')
        grids = F.grid_sample(planes.float(), torch.stack((u, v), -1)[None].expand(3, -1, -1, -1), mode='bilinear', align_corners=False).to(kind)
        weight, bias = self.w['decoder.layers.0.weight'], self.w['decoder.layers.0.bias']
        # xy: [y, x], xz: [z, x], yz: [z, y], each with the 64 sums of its own 40 features.
        xy, xz, yz = (torch.einsum('chw,oc->hwo', g, weight[:, i * 40:i * 40 + 40]) for i, g in enumerate(grids))
        out = torch.empty((n, n, n), device=device, dtype=torch.float32)
        for z in range(0, n, 16):
            h = xy[None] + xz[z:z + 16, None] + yz[z:z + 16, :, None] + bias
            for i in range(2, 18, 2):
                h = self.linear(F.silu(h), f'decoder.layers.{i}')
            h = F.silu(h)
            out[z:z + 16] = F.linear(h, self.w['decoder.layers.18.weight'][:1], self.w['decoder.layers.18.bias'][:1])[..., 0].float()
        return out - EDGE


def rounded(low, high, x):
    t = ((x - low) / (high - low)).clamp(0, 1)
    return t * t * (3 - 2 * t)


class Shape:
    """One picture on its way to being a thing."""

    def __init__(self, net, picture, n):
        self.net, self.n = net, n
        # How much of the thing's outline and the picture's is the same, once they lie over each other.
        self.alike = 0.0
        cut = torch.from_numpy(np.asarray(Image.open(picture).convert('RGBA')).copy()).to(device).permute(2, 0, 1).float() / 255
        ys, xs = (torch.nonzero(cut[3].amax(d) > 0.5)[:, 0] for d in (1, 0))
        if not len(ys) or not len(xs):
            raise ValueError('The picture is empty.')
        cut = cut[:, ys[0]:ys[-1] + 1, xs[0]:xs[-1] + 1]
        h, w = cut.shape[1:]
        side = int(max(h, w) / FILLS)
        left, top = (side - w) // 2, (side - h) // 2
        cut = F.pad(cut, (left, side - w - left, top, side - h - top))
        solid = cut[3:]
        # Multiplied by how solid it is, so that nothing of the old background comes through at the edge.
        self.photo = torch.cat([cut[:3] * solid, solid])[None]
        seen = self.photo[:, :3] + 0.5 * (1 - self.photo[:, 3:])
        self.planes = net.planes(F.interpolate(seen, size=(PICTURE, PICTURE), mode='bilinear', antialias=True, align_corners=False).clamp(0, 1))
        self.block = net.field(self.planes, n)

    def solid(self, places):
        """The block at any places, of shape (..., 3)."""
        flat = (places / RADIUS).reshape(1, 1, 1, -1, 3)
        return F.grid_sample(self.block[None, None], flat, mode='bilinear', padding_mode='zeros', align_corners=True).reshape(places.shape[:-1])

    def fit(self):
        """How the picture lies over the block as its camera sees it. The network puts a thing about where the
        picture has it, but not to the dot: their outlines tell by how much. Middle and half size, each way."""
        k = 128
        line = (torch.arange(k, device=device) + 0.5) / k * 2 - 1
        v, u = torch.meshgrid(line, line, indexing='ij')
        ray = torch.stack((-torch.ones_like(u), u * WIDE, -v * WIDE), -1)
        far = torch.linspace(AWAY - RADIUS * 1.2, AWAY + RADIUS * 1.2, 96, device=device)
        eye = torch.tensor([AWAY, 0.0, 0.0], device=device)
        there = (self.solid(eye + ray[None] * far[:, None, None, None]) > 0).any(0)
        real = F.interpolate(self.photo[:, 3:], size=(k, k), mode='area')[0, 0] > 0.5

        def ends(mask, way):
            # Leaving out the last hundredth: one thin hair is no outline.
            part = mask.sum(way).float().cumsum(0)
            part = part / part[-1].clamp(min=1)
            low = torch.searchsorted(part, torch.tensor([0.01, 0.99], device=device))
            return line[low.clamp(max=k - 1)]

        if not there.any():
            return None
        out = []
        for way in (0, 1):
            a, b = ends(there, way), ends(real, way)
            size = ((b[1] - b[0]) / (a[1] - a[0]).clamp(min=0.05)).clamp(0.8, 1.25)
            out.append((size, (b[0] + b[1]) / 2 - size * (a[0] + a[1]) / 2))
        (su, ou), (sv, ov) = out
        moved = F.grid_sample(there[None, None].float(), torch.stack(((u - ou) / su, (v - ov) / sv), -1)[None], mode='bilinear', align_corners=False)[0, 0] > 0.5
        # Thin parts that lie a little beside each other are still the same parts.
        near = lambda mask, of: ((F.max_pool2d(mask[None, None].float(), 7, 1, 3)[0, 0] > 0.5) & of).sum() / of.sum().clamp(min=1)
        self.alike = float(torch.minimum(near(moved, real), near(real, moved)))
        return out

    def colours(self, places):
        """A picture for the outside: the photo where its camera saw the thing, and the network's guess elsewhere.
        `places` holds what each dot shows, in steps of the block and the engine's directions."""
        size = places.shape[0]
        used = places[..., 0] > -500
        p = places[used] / (self.n - 1) * 2 - 1
        p = torch.stack((p[:, 2], p[:, 0], p[:, 1]), -1) * RADIUS
        guess = torch.sigmoid(self.net.at(self.planes, p)[:, 1:].float())
        step = 2 * RADIUS / (self.n - 1)
        around = torch.eye(3, device=device) * step * 1.5
        n = F.normalize(torch.stack([self.solid(p - a) - self.solid(p + a) for a in around], -1), dim=-1)
        eye = torch.tensor([AWAY, 0.0, 0.0], device=device)
        to = eye - p
        away = to.norm(dim=-1, keepdim=True)
        to = to / away
        straight = (n * to).sum(-1)
        # What stands between a place and the camera hides it. Starting a little outside, or it would hide itself.
        hidden = torch.zeros(len(p), dtype=torch.bool, device=device)
        for i in range(48):
            hidden |= self.solid(p + n * step * 1.5 + to * step * (1 + i * 2.2)) > 0
        weight = torch.zeros(len(p), device=device)
        colour = guess
        fit = self.fit()
        if fit:
            (su, ou), (sv, ov) = fit
            uv = torch.stack((p[:, 1] / ((AWAY - p[:, 0]) * WIDE) * su + ou, -p[:, 2] / ((AWAY - p[:, 0]) * WIDE) * sv + ov), -1)
            # Away from the outline by a few dots, where a photo already shows some of what is behind.
            r = max(1, round(self.photo.shape[-1] / 250))
            sure = -F.max_pool2d(-self.photo[:, 3:], r * 2 + 1, 1, r)
            got = F.grid_sample(torch.cat([self.photo, sure], 1), uv[None, None], mode='bilinear', align_corners=False)[0, :, 0].T
            photo = got[:, :3] / got[:, 3:4].clamp(min=0.01)
            weight = rounded(0.15, 0.5, straight) * rounded(0.5, 0.95, got[:, 4]) * ~hidden
            # The guess is a little dull. What both of them know tells how to make the rest match the photo.
            both = weight > 0.8
            if both.sum() > 500:
                a, b = guess[both], photo[both]
                ma, mb = a.mean(0), b.mean(0)
                gain = (((a - ma) * (b - mb)).mean(0) / ((a - ma) ** 2).mean(0).clamp(min=1e-4)).clamp(0.7, 1.5)
                guess = (mb + (guess - ma) * gain).clamp(0, 1)
            colour = guess + (photo - guess) * weight[:, None]
        sheet = torch.zeros((1, 4, size, size), device=device)
        sheet[0, :, used] = torch.cat([colour, torch.ones_like(colour[:, :1])], -1).T
        return spread(sheet)


def spread(sheet):
    """Fills the dots that show nothing from the nearest that do, so that no smaller copy of the picture mixes a
    piece with what lies beside it."""
    levels = [sheet]
    while levels[-1].shape[-1] > 1:
        levels.append(F.avg_pool2d(levels[-1], 2))
    rest = levels[-1][:, :3] / levels[-1][:, 3:].clamp(min=1e-6)
    for level in reversed(levels[:-1]):
        rest = F.interpolate(rest, size=level.shape[-2:], mode='nearest')
        part = level[:, 3:].clamp(0, 1)
        rest = torch.where(part > 0, level[:, :3] / part.clamp(min=1e-6), rest)
    return rest[0]


def main(weights):
    began = time.time()
    net, shape = Net(weights), None

    def say(m):
        print(json.dumps(m), flush=True)

    with torch.inference_mode():
        # The first picture is several times slower than the next, so this one is nobody's.
        net.field(net.planes(torch.full((1, 3, PICTURE, PICTURE), 0.5, device=device)), 32).sum().item()
        say({'ready': True, 'on': device.type, 'ms': round((time.time() - began) * 1000)})
        for line in sys.stdin:
            m = json.loads(line)
            began = time.time()
            try:
                if m['do'] == 'solid':
                    shape = Shape(net, m['picture'], m['n'])
                    shape.block.cpu().numpy().astype('<f4').tofile(m['to'])
                    more = {}
                else:
                    places = torch.from_numpy(np.fromfile(m['places'], '<f4')).to(device).view(m['size'], m['size'], 3)
                    sheet = shape.colours(places)
                    sheet = (sheet.clamp(0, 1) * 255 + 0.5).byte().permute(1, 2, 0).cpu().numpy()
                    Image.fromarray(sheet).save(m['to'], quality=90)
                    shape, more = None, {'alike': round(shape.alike, 3)}
                say({'id': m['id'], 'ok': True, 'ms': round((time.time() - began) * 1000), **more})
            except Exception as e:
                shape = None
                say({'id': m['id'], 'ok': False, 'error': f'{type(e).__name__}: {e}'[:300]})


if __name__ == '__main__':
    main(sys.argv[1])
