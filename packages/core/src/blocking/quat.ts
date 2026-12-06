import type { Vec3 } from "./spec.js";

/** Quaternion [x, y, z, w]. Small pure helpers so posing runs in core with no three.js. */
export type Quat = [number, number, number, number];

export const Q_ID: Quat = [0, 0, 0, 1];
const DEG = Math.PI / 180;

export function qMul(a: Quat, b: Quat): Quat {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}

export function qAxis(axis: Vec3, rad: number): Quat {
  const s = Math.sin(rad / 2);
  return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(rad / 2)];
}

/** Rotation from Euler degrees applied X, then Y, then Z in the bone's own frame (three.js "XYZ"). */
export function qEulerDeg(x: number, y: number, z: number): Quat {
  return qMul(qMul(qAxis([1, 0, 0], x * DEG), qAxis([0, 1, 0], y * DEG)), qAxis([0, 0, 1], z * DEG));
}

/** The inverse of `qEulerDeg`: X, Y, Z degrees with Y in [-90, 90]. */
export function qToEulerDeg(q: Quat): Vec3 {
  const [x, y, z, w] = q;
  const m02 = 2 * (x * z + y * w);
  const m12 = 2 * (y * z - x * w);
  const m22 = 1 - 2 * (x * x + y * y);
  const m01 = 2 * (x * y - z * w);
  const m00 = 1 - 2 * (y * y + z * z);
  const r = 180 / Math.PI;
  const sy = Math.max(-1, Math.min(1, m02));
  if (Math.abs(sy) > 0.99999) {
    // Gimbal: X and Z turn about the same axis, so put it all on X.
    const m21 = 2 * (y * z + x * w);
    const m11 = 1 - 2 * (x * x + z * z);
    return [Math.atan2(m21, m11) * r, Math.asin(sy) * r, 0];
  }
  return [Math.atan2(-m12, m22) * r, Math.asin(sy) * r, Math.atan2(-m01, m00) * r];
}

export function qYawDeg(yaw: number): Quat {
  return qAxis([0, 1, 0], yaw * DEG);
}

export function qInv(q: Quat): Quat {
  return [-q[0], -q[1], -q[2], q[3]];
}

export function qNorm(q: Quat): Quat {
  const n = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  return [q[0] / n, q[1] / n, q[2] / n, q[3] / n];
}

export function qRot(q: Quat, v: Vec3): Vec3 {
  const [x, y, z, w] = q;
  const ix = w * v[0] + y * v[2] - z * v[1];
  const iy = w * v[1] + z * v[0] - x * v[2];
  const iz = w * v[2] + x * v[1] - y * v[0];
  const iw = -x * v[0] - y * v[1] - z * v[2];
  return [ix * w + iw * -x + iy * -z - iz * -y, iy * w + iw * -y + iz * -x - ix * -z, iz * w + iw * -z + ix * -y - iy * -x];
}

/** Shortest rotation that turns unit vector `a` onto unit vector `b`. */
export function qFromTo(a: Vec3, b: Vec3): Quat {
  const d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  if (d < -0.999999) {
    const axis = Math.abs(a[0]) < 0.9 ? cross(a, [1, 0, 0]) : cross(a, [0, 1, 0]);
    return qAxis(unit(axis), Math.PI);
  }
  const c = cross(a, b);
  return qNorm([c[0], c[1], c[2], 1 + d]);
}

export function qSlerp(a: Quat, b: Quat, u: number): Quat {
  let [bx, by, bz, bw] = b;
  let d = a[0] * bx + a[1] * by + a[2] * bz + a[3] * bw;
  if (d < 0) { bx = -bx; by = -by; bz = -bz; bw = -bw; d = -d; }
  if (d > 0.9995) return qNorm([a[0] + (bx - a[0]) * u, a[1] + (by - a[1]) * u, a[2] + (bz - a[2]) * u, a[3] + (bw - a[3]) * u]);
  const th = Math.acos(d);
  const s = Math.sin(th);
  const wa = Math.sin((1 - u) * th) / s;
  const wb = Math.sin(u * th) / s;
  return [a[0] * wa + bx * wb, a[1] * wa + by * wb, a[2] * wa + bz * wb, a[3] * wa + bw * wb];
}

export const add3 = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub3 = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale3 = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
export const len3 = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
export const dot3 = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
export function unit(a: Vec3): Vec3 {
  const n = len3(a);
  return n > 1e-9 ? [a[0] / n, a[1] / n, a[2] / n] : [0, 1, 0];
}
