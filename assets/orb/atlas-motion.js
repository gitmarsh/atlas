// The mascot's moods, and the loop that eases between them.
import { drawMascot } from "./atlas-scene.js";
const MOODS = {
    // Orbits, in radians per second.
    idle: { orbit: 1.5, sheen: 0.45, perch: 0, think: 0, listen: 0, speak: 0 },
    thinking: { orbit: 5.4, sheen: 1.6, perch: 0, think: 1, listen: 0, speak: 0 },
    // Listening and speaking, the ball sits on the arch, as in the Atlas art.
    listening: { orbit: 0.5, sheen: 0.5, perch: 1, think: 0, listen: 1, speak: 0 },
    speaking: { orbit: 0.5, sheen: 0.8, perch: 1, think: 0, listen: 0, speak: 1 },
};
// How fast a new mood and the voice level take over (per second).
const MOOD_EASE = 4;
const LEVEL_EASE = 14;
// The ball's place on the orbit in a still picture: upper right, as in the
// Atlas logo.
const START = -0.35;
// How fast it comes to rest and wakes up again (per second).
const REST_EASE = 1.8;
// Runs the mascot on a canvas while it is on screen, the tab is visible and
// motion is allowed; otherwise it holds a still picture.
export function runMascot(canvas) {
    const ctx = canvas.getContext("2d");
    const reduce = matchMedia("(prefers-reduced-motion: reduce)");
    const night = matchMedia("(prefers-color-scheme: dark)");
    let knobs = null;
    const mood = { ...MOODS.idle };
    let light = false;
    let level = 0;
    let time = 0;
    let orbit = START;
    let sheen = 0;
    let last = 0;
    // 1 while it moves, 0 at rest. At rest nothing is drawn, so it costs nothing.
    let pace = 1;
    let asleep = false;
    let raf = 0;
    let visible = false;
    function draw() {
        const width = canvas.clientWidth;
        if (!ctx || !width || !knobs)
            return;
        // Twice as fine as shown, so the thin edges stay smooth on every screen.
        const pixels = Math.round(width * 2);
        if (canvas.width !== pixels)
            canvas.width = canvas.height = pixels;
        // Made-up speech: syllables, with a pause now and then.
        const beat = Math.abs(Math.sin(time * 5.1) * Math.sin(time * 3.3 + 1)) ** 0.7;
        const chat = beat * Math.min(1, Math.max(0, 0.7 + 0.9 * Math.sin(time * 0.9 + 1)));
        const talk = knobs.level === undefined ? chat : level;
        drawMascot(ctx, width, pixels, {
            ...mood,
            time,
            orbit,
            sheen,
            voice: Math.min(1, mood.speak * talk + mood.listen * level),
            light,
        });
    }
    // Follows data-theme, or a .dark or .light class, on any wrapper; without
    // one, the computer's setting.
    function recolor() {
        const near = canvas.closest("[data-theme=dark],[data-theme=light],.dark,.light");
        const dark = near ? near.dataset.theme === "dark" || (near.dataset.theme !== "light" && near.classList.contains("dark")) : night.matches;
        const next = knobs?.theme ? knobs.theme === "light" : !dark;
        if (next === light)
            return false;
        light = next;
        return true;
    }
    function settle() {
        if (!knobs)
            return;
        Object.assign(mood, MOODS[knobs.state]);
        level = knobs.level ?? 0;
    }
    function frame(now) {
        raf = requestAnimationFrame(frame);
        if (!knobs)
            return;
        const dt = Math.max(0, Math.min(now - last, 100)) / 1000;
        last = now;
        const goal = MOODS[knobs.state];
        const ease = 1 - Math.exp(-dt * MOOD_EASE);
        for (const key of Object.keys(mood))
            mood[key] += (goal[key] - mood[key]) * ease;
        level += ((knobs.level ?? 0) - level) * (1 - Math.exp(-dt * LEVEL_EASE));
        pace += ((knobs.rest ? 0 : 1) - pace) * (1 - Math.exp(-dt * REST_EASE));
        const step = dt * (knobs.speed ?? 1) * pace;
        time += step;
        orbit += step * mood.orbit;
        // It comes to rest where the logo has the ball, never in front of the arch.
        if (knobs.rest) {
            const home = START + Math.ceil((orbit - START) / (Math.PI * 2) - 0.02) * Math.PI * 2;
            orbit += (home - orbit) * (1 - Math.exp(-dt * REST_EASE));
            if (pace < 0.01 && Math.abs(home - orbit) < 0.01) {
                asleep = true;
                sync();
            }
        }
        sheen += step * mood.sheen;
        draw();
    }
    function sync() {
        const run = visible && !asleep && !reduce.matches && !document.hidden;
        if (run && !raf) {
            last = performance.now();
            raf = requestAnimationFrame(frame);
        }
        else if (!run && raf) {
            cancelAnimationFrame(raf);
            raf = 0;
        }
        if (reduce.matches)
            settle();
        if (!raf && visible)
            draw();
    }
    const retheme = () => {
        if (recolor() && !raf)
            draw();
    };
    const resizer = new ResizeObserver(draw);
    resizer.observe(canvas);
    const watcher = new IntersectionObserver(([entry]) => {
        visible = entry?.isIntersecting ?? false;
        sync();
    });
    watcher.observe(canvas);
    const theme = new MutationObserver(retheme);
    for (let el = canvas.parentElement; el; el = el.parentElement)
        theme.observe(el, { attributeFilter: ["class", "data-theme"] });
    night.addEventListener("change", retheme);
    reduce.addEventListener("change", sync);
    document.addEventListener("visibilitychange", sync);
    return {
        set(value) {
            const first = !knobs;
            knobs = value;
            // The first picture shows the mood as it is; later moods ease in.
            if (first || reduce.matches)
                settle();
            recolor();
            if (!value.rest)
                asleep = false;
            sync();
        },
        stop() {
            cancelAnimationFrame(raf);
            resizer.disconnect();
            watcher.disconnect();
            theme.disconnect();
            night.removeEventListener("change", retheme);
            reduce.removeEventListener("change", sync);
            document.removeEventListener("visibilitychange", sync);
        },
    };
}
