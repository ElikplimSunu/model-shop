"""A wall that is an arc of a circle: the same few lines of geometry as lib/building.ts, for the tools that read, draw and check drawings."""
import math


class Curve:
    """From a to z, with its middle `bow` metres to the left of the straight line between them (to the right when negative)."""
    def __init__(self, a, z, bow):
        n = math.dist(a, z)
        u, h = ((z[0] - a[0]) / n, (z[1] - a[1]) / n), abs(bow)
        self.a, self.z, self.bow, self.side = a, z, bow, 1 if bow > 0 else -1
        self.r = (n * n / 4 + h * h) / (2 * h)
        k = self.side * (h - self.r)
        self.c = (a[0] + z[0]) / 2 - u[1] * k, (a[1] + z[1]) / 2 + u[0] * k
        self.start, self.length = math.atan2(a[1] - self.c[1], a[0] - self.c[0]), self.r * 4 * math.atan2(2 * h, n)

    def angle(self, s):
        return self.start - self.side * s / self.r

    def at(self, s, d=0):
        """The point s metres along it and d to its left."""
        k, q = self.angle(s), self.r + self.side * d
        return self.c[0] + q * math.cos(k), self.c[1] + q * math.sin(k)

    def along(self, p):
        """How far along it a point is, and how far to its left: the curve laid out straight."""
        k = self.side * (self.start - math.atan2(p[1] - self.c[1], p[0] - self.c[0])) - self.length / self.r / 2
        return self.length / 2 + self.r * (k - 2 * math.pi * round(k / 2 / math.pi)), self.side * (math.dist(p, self.c) - self.r)

    def points(self, s0=0, s1=None, step=0.03, d=0):
        s1 = self.length if s1 is None else s1
        n = max(2, math.ceil((s1 - s0) / step))
        return [self.at(s0 + (s1 - s0) * i / n, d) for i in range(n + 1)]

    def strip(self, s0, s1, half):
        """The outline of its body from s0 to s1, `half` to each side."""
        return self.points(s0, s1, d=-half) + self.points(s0, s1, d=half)[::-1]
