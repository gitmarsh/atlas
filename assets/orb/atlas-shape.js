// The solid shapes of the Atlas mascot: the two crescents of the Ariat A-mark,
// traced from the brand icon, as smooth 3D blades. Front on, the outline is
// the logo's own.
// Each edge is a list of x, y points, center at 0, y down.
const ARCH_TOP = [-1, 0.751, -0.927, 0.571, -0.792, 0.245, -0.645, -0.078, -0.498, -0.331, -0.351, -0.531, -0.204, -0.678, -0.073, -0.763, 0.053, -0.796, 0.18, -0.767, 0.31, -0.682, 0.457, -0.514, 0.604, -0.286, 0.751, 0.041, 0.898, 0.437, 1, 0.743];
const ARCH_BOTTOM = [-1, 0.751, -0.882, 0.555, -0.751, 0.339, -0.645, 0.163, -0.498, -0.024, -0.351, -0.2, -0.204, -0.331, -0.073, -0.412, 0.053, -0.449, 0.18, -0.42, 0.31, -0.331, 0.457, -0.163, 0.604, 0.061, 0.751, 0.318, 0.898, 0.584, 1, 0.743];
const SWOOSH_TOP = [-1, 0.751, -0.943, 0.604, -0.865, 0.461, -0.718, 0.253, -0.571, 0.139, -0.424, 0.049, -0.278, -0.016, -0.131, -0.045, 0.016, -0.024, 0.163, 0.037, 0.31, 0.131, 0.457, 0.261, 0.604, 0.416, 0.702, 0.531];
const SWOOSH_BOTTOM = [-1, 0.751, -0.939, 0.69, -0.865, 0.608, -0.718, 0.469, -0.571, 0.355, -0.424, 0.273, -0.278, 0.22, -0.131, 0.2, 0.016, 0.204, 0.163, 0.237, 0.31, 0.294, 0.457, 0.371, 0.604, 0.473, 0.702, 0.531];
// Points along the edge, evenly spaced, on a smooth curve (Catmull-Rom).
function smooth(flat, count) {
    const points = [];
    for (let i = 0; i < flat.length; i += 2)
        points.push([flat[i], -flat[i + 1]]);
    const fine = [];
    const last = points.length - 1;
    for (let i = 0; i < last; i++) {
        const p = [Math.max(0, i - 1), i, i + 1, Math.min(last, i + 2)].map((k) => points[k]);
        const on = (k, t) => 0.5 *
            (2 * p[1][k] +
                (p[2][k] - p[0][k]) * t +
                (2 * p[0][k] - 5 * p[1][k] + 4 * p[2][k] - p[3][k]) * t * t +
                (3 * p[1][k] - p[0][k] - 3 * p[2][k] + p[3][k]) * t * t * t);
        for (let j = 0; j < 24; j++)
            fine.push([on(0, j / 24), on(1, j / 24)]);
    }
    fine.push(points[last]);
    const far = [0];
    for (let i = 1; i < fine.length; i++)
        far.push(far[i - 1] + Math.hypot(fine[i][0] - fine[i - 1][0], fine[i][1] - fine[i - 1][1]));
    const out = [];
    for (let i = 0, k = 0; i <= count; i++) {
        const want = (i / count) * far[far.length - 1];
        while (k < far.length - 2 && far[k + 1] < want)
            k++;
        const t = Math.min(1, (want - far[k]) / (far[k + 1] - far[k] || 1));
        out.push([fine[k][0] + (fine[k + 1][0] - fine[k][0]) * t, fine[k][1] + (fine[k + 1][1] - fine[k][1]) * t]);
    }
    return out;
}
const ALONG = 120;
const AROUND = 48;
// Sweeps a rounded bar along the crescent. Per vertex: position, normal, and
// how far along and around the bar it sits.
function blade(topEdge, bottomEdge, depth) {
    const top = smooth(topEdge, ALONG);
    const bottom = smooth(bottomEdge, ALONG);
    const power = (v) => Math.sign(v) * Math.abs(v) ** 0.52;
    const at = (i, j) => {
        const [a, b] = [top[i], bottom[i]];
        const angle = (j / AROUND) * Math.PI * 2;
        const across = 0.5 - 0.5 * power(Math.cos(angle));
        const wide = Math.hypot(a[0] - b[0], a[1] - b[1]);
        // The bar thins out with the crescent, down to the points of the logo.
        const thick = depth * (1 - Math.exp(-wide * 7));
        return [a[0] + (b[0] - a[0]) * across, a[1] + (b[1] - a[1]) * across, power(Math.sin(angle)) * thick];
    };
    const data = [];
    const index = [];
    for (let i = 0; i <= ALONG; i++)
        for (let j = 0; j <= AROUND; j++) {
            const p = at(i, j);
            const [e, w] = [at(Math.min(ALONG, i + 1), j), at(Math.max(0, i - 1), j)];
            const [n, s] = [at(i, j + 1), at(i, j - 1)];
            const u = [e[0] - w[0], e[1] - w[1], e[2] - w[2]];
            const v = [n[0] - s[0], n[1] - s[1], n[2] - s[2]];
            const c = [v[1] * u[2] - v[2] * u[1], v[2] * u[0] - v[0] * u[2], v[0] * u[1] - v[1] * u[0]];
            const size = Math.hypot(...c);
            const normal = size > 1e-9 ? c.map((k) => k / size) : [0, 0, 1];
            data.push(...p, ...normal, i / ALONG, j / AROUND);
            if (i < ALONG && j < AROUND) {
                const k = i * (AROUND + 1) + j;
                index.push(k, k + 1, k + AROUND + 1, k + 1, k + AROUND + 2, k + AROUND + 1);
            }
        }
    return { data: new Float32Array(data), index: new Uint16Array(index) };
}
export const arch = () => blade(ARCH_TOP, ARCH_BOTTOM, 0.2);
export const swoosh = () => blade(SWOOSH_TOP, SWOOSH_BOTTOM, 0.15);
// The flat outlines, for browsers that cannot draw the solid ones.
export const outlines = () => [[ARCH_TOP, ARCH_BOTTOM], [SWOOSH_TOP, SWOOSH_BOTTOM]].map(([a, b]) => [
    ...smooth(a, 60),
    ...smooth(b, 60).reverse(),
]);
