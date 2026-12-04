import { describe, expect, test } from "bun:test";
import type { SwarmSnapshot } from "../extensions/omp-swarm/types";

const STATE = "../extensions/omp-swarm/state";
const COORD = { id: "coordinator", name: "coordinator", role: "Coordinator", kind: "main" as const, model: "m" };

class FakeElement {
	readonly attributes = new Map<string, string>();
	readonly dataset: Record<string, string> = {};
	readonly listeners = new Map<string, Array<(event?: Record<string, unknown>) => void>>();
	readonly classes = new Set<string>();
	readonly classList = {
		add: (...names: string[]) => { for (const name of names) this.classes.add(name); },
		remove: (...names: string[]) => { for (const name of names) this.classes.delete(name); },
		contains: (name: string) => this.classes.has(name),
	};
	children: Array<FakeElement | string> = [];
	id = "";
	title = "";
	type = "";
	value = "1";
	max = "1";
	hidden = false;
	disabled = false;
	tabIndex = 0;
	clientWidth = 800;
	clientHeight = 540;
	scrollLeft = 0;
	scrollTop = 0;
	dateTime = "";
	private _text = "";
	constructor(readonly tag: string) {}
	get className() { return Array.from(this.classes).join(" "); }
	set className(value: string) {
		this.classes.clear();
		for (const part of value.split(/\s+/).filter(Boolean)) this.classes.add(part);
	}
	get textContent(): string {
		if (this.children.length) return this.children.map(c => typeof c === "string" ? c : c.textContent).join("");
		return this._text;
	}
	set textContent(value: string) {
		this.children = [];
		this._text = String(value);
	}
	get childElementCount() { return this.children.filter(c => c instanceof FakeElement).length; }
	get firstElementChild() { return this.children.find(c => c instanceof FakeElement) ?? null; }
	setAttribute(name: string, value: string) {
		this.attributes.set(name, String(value));
		if (name === "class") this.className = String(value);
	}
	getAttribute(name: string) { return this.attributes.get(name) ?? null; }
	append(...items: Array<FakeElement | string>) {
		for (const item of items) {
			if (item instanceof FakeElement && item.tag === "fragment") this.children.push(...item.children);
			else this.children.push(item);
		}
	}
	prepend(...items: Array<FakeElement | string>) {
		const expanded: Array<FakeElement | string> = [];
		for (const item of items) {
			if (item instanceof FakeElement && item.tag === "fragment") expanded.push(...item.children);
			else expanded.push(item);
		}
		this.children.unshift(...expanded);
	}
	replaceChildren(...items: Array<FakeElement | string>) {
		this.children = [];
		this.append(...items);
	}
	querySelectorAll() { return []; }
	querySelector() { return null; }
	contains() { return false; }
	focus() {}
	getBoundingClientRect() { return { left: 0, top: 0, width: this.clientWidth, height: this.clientHeight }; }
	addEventListener(type: string, fn: (event?: Record<string, unknown>) => void) {
		const list = this.listeners.get(type) ?? [];
		list.push(fn);
		this.listeners.set(type, list);
	}
	trigger(type: string, event: Record<string, unknown> = {}) {
		for (const fn of this.listeners.get(type) ?? []) fn({ preventDefault() {}, ...event });
	}
}

function makeHarness(html: string) {
	const elements = new Map<string, FakeElement>();
	const document = {
		activeElement: null,
		getElementById(id: string) {
			if (!elements.has(id)) elements.set(id, new FakeElement(id));
			return elements.get(id)!;
		},
		createElement: (tag: string) => new FakeElement(tag),
		createElementNS: (_ns: string, tag: string) => new FakeElement(tag),
		createDocumentFragment: () => new FakeElement("fragment"),
		createTextNode: (text: string) => text,
	};
	const script = html.match(/<script>([\s\S]*?)<\/script>/)![1];
	const boot = script.indexOf("\nconst views =");
	const api = new Function("document", `${script.slice(0, boot)}
		return {
			render(next, opts = {}) {
				snapshot = next;
				retainedSeqs = new Set(next.messages.map(m => m.seq));
				if (opts.view !== undefined) graphView = opts.view;
				if (opts.followLive !== undefined) followLive = opts.followLive;
				if (opts.cursor !== undefined) cursor = opts.cursor;
				if ('selection' in opts) selection = opts.selection;
				renderGraph();
			},
			zoomBy(factor) { if (typeof zoomBy === 'function') zoomBy(factor); },
			resetCamera() { if (typeof resetCamera === 'function') resetCamera(); },
			renderMembers(next) {
				snapshot = next;
				byId('member-search').value = '';
				renderMembers();
			},
			getViewBox() { return byId('graph-svg').getAttribute('viewBox'); },
		};`)(document) as {
			render: (next: SwarmSnapshot, opts?: Record<string, unknown>) => void;
			zoomBy: (factor: number) => void;
			resetCamera: () => void;
			getViewBox: () => string | null;
			renderMembers: (next: SwarmSnapshot) => void;
		};
	return { document, api };
}

const walk = (root: FakeElement): FakeElement[] => {
	const out: FakeElement[] = [root];
	for (const child of root.children) if (child instanceof FakeElement) out.push(...walk(child));
	return out;
};

describe("Swarm constellation UI", () => {
	test("lays out wave sub-hubs on one inner ring with workers beyond it, non-overlapping circular stars, and keeps star coordinates fixed in Mentions", async () => {
		const { renderSwarmHtml } = await import("../extensions/omp-swarm/ui.ts");
		const { SwarmStore } = await import(STATE);
		const store = new SwarmStore();
		store.registerMember(COORD);
		store.recordTaskBatch("Wave 1", ["S1", "S2", "S3", "S4"].map(name => ({ name, agent: "synth" })));
		store.recordTaskBatch("Wave 2", ["S5", "S6"].map(name => ({ name, agent: "synth" })));
		store.completeMember("S1", "Done S1");
		store.recordAgentMessage("S2", "S3", "Peer handoff");
		store.recordAgentMessage("S6", COORD.id, "Wave 2 update");
		const frame = store.getSnapshot();

		const { document, api } = makeHarness(renderSwarmHtml());
		api.render(frame, { view: "Network", followLive: true, cursor: frame.messages.length, selection: undefined });

		const graph = document.getElementById("graph-svg");
		const all = walk(graph);

		// One ring at origin: the orbit that wave (thread) stars sit on
		const rings = all
			.filter(el => el.tag === "circle" && el.classList.contains("constellation-ring"))
			.map(el => ({ cx: Number(el.getAttribute("cx")), cy: Number(el.getAttribute("cy")), r: Number(el.getAttribute("r")) }));
		expect(rings.length).toBe(1);
		expect(rings[0].cx).toBe(0);
		expect(rings[0].cy).toBe(0);
		expect(rings[0].r).toBeGreaterThan(0);

		// Straight fractal skeleton: hub -> each wave star, wave star -> each of its workers; no orbital arcs
		const treeEdges = all.filter(el => el.tag === "path" && el.classList.contains("tree-edge"));
		expect(treeEdges.length).toBe(frame.threads.length + frame.members.filter(m => m.kind !== "main").length);
		expect(treeEdges.some(el => (el.getAttribute("d") ?? "").includes(" A "))).toBe(false);

		// Member stars are circles with on-node status glyphs, no 180x60 rects, and no overlapping centers
		const memberGroups = all.filter(el => el.dataset.key?.startsWith("member:"));
		expect(memberGroups.length).toBe(frame.members.length);
		const memberStars = memberGroups.map(group => {
			expect(group.children.some(c => c instanceof FakeElement && c.tag === "rect")).toBe(false);
			const circle = walk(group).find(el => el.tag === "circle" && el.classList.contains("member-star"))!;
			expect(circle).toBeDefined();
			const glyph = walk(group).find(el => el.tag === "text" && el.classList.contains("star-glyph"));
			expect(glyph).toBeDefined();
			expect(glyph!.getAttribute("aria-hidden")).toBe("true");
			expect(glyph!.textContent.trim().length).toBeGreaterThan(0);
			return {
				id: group.dataset.key.slice("member:".length),
				cx: Number(circle.getAttribute("cx")),
				cy: Number(circle.getAttribute("cy")),
				r: Number(circle.getAttribute("r")),
				glyph: glyph!.textContent.trim(),
			};
		});
		// The coordinator sits on the hub; workers sit beyond the wave ring
		for (const star of memberStars) {
			const radius = Math.hypot(star.cx, star.cy);
			if (star.id === COORD.id) expect(radius).toBeCloseTo(0, 0);
			else expect(radius).toBeGreaterThan(rings[0].r);
		}
		// Status glyphs differ between statuses so color is never alone
		const statusOf = (id: string) => frame.members.find(m => m.id === id)!.status;
		const glyphOf = (id: string) => memberStars.find(s => s.id === id)!.glyph;
		expect(statusOf("S1")).not.toBe(statusOf("S2"));
		expect(glyphOf("S1")).not.toBe(glyphOf("S2"));
		for (let i = 0; i < memberStars.length; i++) {
			for (let j = i + 1; j < memberStars.length; j++) {
				const a = memberStars[i], b = memberStars[j];
				const dist = Math.hypot(a.cx - b.cx, a.cy - b.cy);
				expect(dist).toBeGreaterThan(a.r + b.r);
			}
		}

		// Lane buttons live in regions and never contain member buttons; thread branch stars orbit ring1 with glyphs
		const laneGroups = all.filter(el => el.dataset.key?.startsWith("lane:"));
		expect(laneGroups.length).toBe(1 + frame.threads.length);
		for (const laneGroup of laneGroups) {
			expect(walk(laneGroup).some(el => el.dataset.key?.startsWith("member:"))).toBe(false);
			if (laneGroup.dataset.key === "lane:coordinator") continue;
			const star = walk(laneGroup).find(el => el.tag === "circle" && el.classList.contains("lane-star"))!;
			expect(star).toBeDefined();
			expect(Math.hypot(Number(star.getAttribute("cx")), Number(star.getAttribute("cy")))).toBeCloseTo(rings[0].r, 0);
			const glyph = walk(laneGroup).find(el => el.tag === "text" && el.classList.contains("star-glyph"));
			expect(glyph?.getAttribute("aria-hidden")).toBe("true");
			expect(glyph!.textContent.trim().length).toBeGreaterThan(0);
		}
		// Each wave is a sub-hub with straight edges to its workers
		for (const thread of frame.threads) {
			const group = laneGroups.find(el => el.dataset.key === "lane:thread:" + thread.id)!;
			const hub = walk(group).find(el => el.tag === "circle" && el.classList.contains("lane-star"))!;
			const hx = Number(hub.getAttribute("cx")), hy = Number(hub.getAttribute("cy"));
			// Skeleton edges run hub -> wave star and wave star -> each of its workers
			const segments = treeEdges.map(el => (el.getAttribute("d") ?? "").match(/-?[\d.e+-]+/g)!.map(Number));
			const hasEdge = (ax: number, ay: number, bx: number, by: number) => segments.some(([x1, y1, x2, y2]) =>
				Math.hypot(x1 - ax, y1 - ay) < .5 && Math.hypot(x2 - bx, y2 - by) < .5);
			expect(hasEdge(0, 0, hx, hy)).toBe(true);
			for (const star of memberStars) {
				if (frame.members.find(m => m.id === star.id)!.threadId !== thread.id) continue;
				expect(Math.hypot(star.cx, star.cy)).toBeGreaterThan(Math.hypot(hx, hy));
				expect(hasEdge(hx, hy, star.cx, star.cy)).toBe(true);
			}
		}

		// Network view draws only peer-to-peer messages (no coordinator arrows)
		const peerMessages = frame.messages.filter(m => m.from !== COORD.id && m.to !== COORD.id && m.from !== m.to);
		expect(peerMessages.length).toBeGreaterThan(0);
		const networkSeqs = all
			.filter(el => el.dataset.key?.startsWith("message:"))
			.map(el => Number(el.dataset.key.slice("message:".length)));
		expect(networkSeqs).toEqual(peerMessages.map(m => m.seq));

		// Mentions view keeps coordinator messages in #mention-items without drawing coordinator SVG edges or moving stars
		api.render(frame, { view: "Mentions", selection: { kind: "member", id: COORD.id } });
		const afterStars = walk(graph)
			.filter(el => el.dataset.key?.startsWith("member:"))
			.map(group => {
				const circle = walk(group).find(el => el.tag === "circle" && el.classList.contains("member-star"))!;
				return { id: group.dataset.key.slice("member:".length), cx: Number(circle.getAttribute("cx")), cy: Number(circle.getAttribute("cy")) };
			});
		expect(afterStars).toEqual(memberStars.map(({ id, cx, cy }) => ({ id, cx, cy })));
		const visibleSeqs = walk(graph)
			.filter(el => el.dataset.key?.startsWith("message:"))
			.map(el => Number(el.dataset.key.slice("message:".length)));
		expect(visibleSeqs).toEqual([]);
		const mentionSeqs = walk(document.getElementById("mention-items"))
			.filter(el => el.tag === "button" && el.dataset.key)
			.map(el => Number(el.dataset.key));
		expect(mentionSeqs).toEqual(frame.messages.filter(m => m.from === COORD.id || m.to === COORD.id).map(m => m.seq));
	});

	test("gives each wave an angle share proportional to its worker count and puts every worker on one outer orbit", async () => {
		const { renderSwarmHtml } = await import("../extensions/omp-swarm/ui.ts");
		const { SwarmStore } = await import(STATE);
		const store = new SwarmStore();
		store.registerMember(COORD);
		store.recordTaskBatch("Wave 1", ["A1", "A2", "A3"].map(name => ({ name, agent: "synth" })));
		store.recordTaskBatch("Wave 2", [{ name: "B1", agent: "synth" }]);
		store.recordTaskBatch("Wave 3", ["C1", "C2"].map(name => ({ name, agent: "synth" })));
		const frame = store.getSnapshot();
		expect(frame.threads.map(thread => thread.memberIds.length)).toEqual([3, 1, 2]);

		const { document, api } = makeHarness(renderSwarmHtml());
		api.render(frame, { view: "Network", followLive: true, cursor: frame.messages.length, selection: undefined });
		const all = walk(document.getElementById("graph-svg"));
		const polar = (key: string, cls: string) => {
			const group = all.find(el => el.dataset.key === key)!;
			const circle = walk(group).find(el => el.tag === "circle" && el.classList.contains(cls))!;
			const x = Number(circle.getAttribute("cx")), y = Number(circle.getAttribute("cy"));
			return { radius: Math.hypot(x, y), deg: Math.atan2(y, x) * 180 / Math.PI };
		};
		// Clockwise sweep from a to b in [0, 360), and signed offset in [-180, 180)
		const sweep = (a: number, b: number) => (((b - a) % 360) + 360) % 360;
		const offset = (a: number, b: number) => sweep(a, b + 180) - 180;

		const ring = Number(all.find(el => el.tag === "circle" && el.classList.contains("constellation-ring"))!.getAttribute("r"));
		const stars = frame.threads.map(thread => polar("lane:thread:" + thread.id, "lane-star"));
		for (const star of stars) expect(star.radius).toBeCloseTo(ring, 0);

		// 6 workers -> 60 degrees each: sectors of 180, 60 and 120 degrees, swept clockwise from north
		expect(sweep(-90, stars[0].deg)).toBeCloseTo(90, 0);
		expect(sweep(stars[0].deg, stars[1].deg)).toBeCloseTo(120, 0);
		expect(sweep(stars[1].deg, stars[2].deg)).toBeCloseTo(90, 0);
		expect(sweep(stars[2].deg, stars[0].deg)).toBeCloseTo(150, 0);

		// Every worker sits on one shared orbit outside the wave ring
		const workers = frame.threads.map(thread => thread.memberIds.map(id => polar("member:" + id, "member-star")));
		const orbit = workers[0][0].radius;
		expect(orbit).toBeGreaterThan(ring);
		for (const worker of workers.flat()) expect(worker.radius).toBeCloseTo(orbit, 0);

		// Workers are centered on their wave's direction; a wave's spread is capped at 120 degrees in total
		const offsets = workers.map((list, i) => list.map(worker => offset(stars[i].deg, worker.deg)).sort((a, b) => a - b));
		expect(offsets[0].length).toBe(3);
		expect(offsets[0][0]).toBeCloseTo(-40, 0);
		expect(offsets[0][1]).toBeCloseTo(0, 0);
		expect(offsets[0][2]).toBeCloseTo(40, 0);
		expect(offsets[1].length).toBe(1);
		expect(offsets[1][0]).toBeCloseTo(0, 0);
		expect(offsets[2].length).toBe(2);
		expect(offsets[2][0]).toBeCloseTo(-30, 0);
		expect(offsets[2][1]).toBeCloseTo(30, 0);
	});

	test("zigzags wave stars over two radii when one circle would be larger, draws no ring, and fits the view to the content", async () => {
		const { renderSwarmHtml } = await import("../extensions/omp-swarm/ui.ts");
		const { SwarmStore } = await import(STATE);
		const store = new SwarmStore();
		store.registerMember(COORD);
		[3, 2, 1, 1, 1, 1, 2].forEach((count, wave) => store.recordTaskBatch("Wave " + (wave + 1),
			Array.from({ length: count }, (_, k) => ({ name: "W" + (wave + 1) + "abc"[k], agent: "synth" }))));
		const frame = store.getSnapshot();
		expect(frame.threads.map(thread => thread.memberIds.length)).toEqual([3, 2, 1, 1, 1, 1, 2]);

		const { document, api } = makeHarness(renderSwarmHtml());
		api.render(frame, { view: "Network", followLive: true, cursor: frame.messages.length, selection: undefined });
		const all = walk(document.getElementById("graph-svg"));
		expect(all.filter(el => el.tag === "circle" && el.classList.contains("constellation-ring")).length).toBe(0);

		const radius = (key: string, cls: string) => {
			const group = all.find(el => el.dataset.key === key)!;
			const circle = walk(group).find(el => el.tag === "circle" && el.classList.contains(cls))!;
			return Math.hypot(Number(circle.getAttribute("cx")), Number(circle.getAttribute("cy")));
		};
		// 11 units of 360/11 degrees: same-radius neighbours are two units apart, so the inner radius is 190 / (2 * TAU / 11) - 24
		frame.threads.forEach((thread, i) => {
			const star = radius("lane:thread:" + thread.id, "lane-star");
			expect(star).toBeCloseTo(i % 2 ? 218.3 : 142.3, 0);
			// Workers sit 72 beyond their own wave star's radius
			for (const id of thread.memberIds) expect(radius("member:" + id, "member-star")).toBeCloseTo(star + 72, 0);
		});

		// Fit shows the content's bounding box (about 997 units wide), not a 1207-unit square with a fixed margin
		const [, , width, height] = (api.getViewBox() ?? "").split(/\s+/).map(Number);
		expect(Math.min(width - 1040, height - 700)).toBeLessThan(0);
	});

	test("supports zoom in, zoom out, and fit camera reset via SVG viewBox", async () => {
		const { renderSwarmHtml } = await import("../extensions/omp-swarm/ui.ts");
		const { SwarmStore } = await import(STATE);
		const store = new SwarmStore();
		store.registerMember(COORD);
		store.recordTaskBatch("Wave 1", [{ name: "S1", agent: "synth" }, { name: "S2", agent: "synth" }]);
		const frame = store.getSnapshot();

		const { api } = makeHarness(renderSwarmHtml());
		api.render(frame, { view: "Network", followLive: true, cursor: frame.messages.length });
		const parseBox = () => (api.getViewBox() ?? "").split(/\s+/).map(Number);

		const initial = parseBox();
		expect(initial.length).toBe(4);
		expect(initial[2]).toBeGreaterThan(0);

		api.zoomBy(1.5);
		const zoomedIn = parseBox();
		expect(zoomedIn[2]).toBeLessThan(initial[2]);
		expect(zoomedIn[3]).toBeLessThan(initial[3]);

		api.zoomBy(0.5);
		const zoomedOut = parseBox();
		expect(zoomedOut[2]).toBeGreaterThan(zoomedIn[2]);

		api.resetCamera();
		expect(parseBox()).toEqual(initial);
	});

	test("renders side-by-side Graph workspace, zoom controls, Members grid, and preserves Vice & a11y contracts", async () => {
		const { renderSwarmHtml } = await import("../extensions/omp-swarm/ui.ts");
		const html = renderSwarmHtml();
		expect(html).toContain('class="graph-workspace"');
		expect(html).toContain('class="graph-stage"');
		expect(html).toContain('class="graph-side"');
		expect(html).toContain('id="zoom-in"');
		expect(html).toContain('id="zoom-out"');
		expect(html).toContain('id="zoom-fit"');
		expect(html).toContain(".member-grid");
		expect(html).toContain(".constellation-ring");
		expect(html).toContain(".tree-edge");
		expect(html).not.toContain("const NODE_W = 180;");
		expect(html).not.toContain("innerHTML");
	});

	test("renders active and retired Members lists as .member-grid", async () => {
		const { renderSwarmHtml } = await import("../extensions/omp-swarm/ui.ts");
		const { SwarmStore } = await import(STATE);
		const store = new SwarmStore();
		store.registerMember(COORD);
		store.recordTaskBatch("Wave 1", [{ name: "S1", agent: "synth" }, { name: "S2", agent: "synth" }]);
		store.completeMember("S1", "Done S1");
		store.retireMember("S1");
		const frame = store.getSnapshot();
		expect(frame.members.some(m => m.status === "retired")).toBe(true);

		const { document, api } = makeHarness(renderSwarmHtml());
		api.renderMembers(frame);
		for (const id of ["members", "retired-members"]) {
			const list = document.getElementById(id).firstElementChild as FakeElement | null;
			expect(list?.tag).toBe("ul");
			expect(list!.classList.contains("member-grid")).toBe(true);
		}
	});

	test("renders only peer-to-peer arrows on the constellation canvas and simplifies the legend", async () => {
		const { renderSwarmHtml } = await import("../extensions/omp-swarm/ui.ts");
		const { SwarmStore } = await import(STATE);
		const html = renderSwarmHtml();
		const legend = html.match(/<div class="legend"[\s\S]*?<\/div>/)?.[0] ?? "";
		expect(legend).toContain("Peer message");
		expect(legend).not.toContain("Waiting for coordinator");
		expect(legend).not.toContain("line-key spawn");
		expect(legend).not.toContain("line-key wait");

		const store = new SwarmStore();
		store.registerMember(COORD);
		store.recordTaskBatch("Wave 1", [{ name: "S1", agent: "synth" }, { name: "S2", agent: "synth" }]);
		store.recordTaskBatch("Wave 2", [{ name: "S3", agent: "synth" }]);
		store.recordAgentMessage(COORD.id, "S1", "Owner note", "owner-edit");
		store.recordAgentMessage("S1", COORD.id, "Status info", "info");
		store.recordAgentMessage("S1", "S2", "Peer ping", "info");
		store.recordAgentMessage("S2", "S1", "Peer pong", "info");
		store.completeMember("S1", "Done S1");
		store.completeMember("S2", "Blocked S2", true);
		const frame = store.getSnapshot();

		const { document, api } = makeHarness(html);
		api.render(frame, { view: "Network", followLive: true, cursor: frame.messages.length, selection: undefined });
		const all = walk(document.getElementById("graph-svg"));
		const center = (group: FakeElement, cls: string) => {
			const c = walk(group).find(el => el.tag === "circle" && el.classList.contains(cls))!;
			return { x: Number(c.getAttribute("cx")), y: Number(c.getAttribute("cy")) };
		};
		const star = (id: string) => center(all.find(el => el.dataset.key === "member:" + id)!, "member-star");
		const ends = (d: string) => {
			const n = d.match(/-?[\d.]+(?:e[+-]?\d+)?/g)!.map(Number);
			return { start: { x: n[0], y: n[1] }, end: { x: n[n.length - 2], y: n[n.length - 1] } };
		};
		const near = (p: { x: number; y: number }, q: { x: number; y: number }, max: number) => Math.hypot(p.x - q.x, p.y - q.y) <= max;

		// Coordinator spawn, owner-edit, info, done, and blocked members render zero SVG edge arrows
		expect(all.some(el => el.classList.contains("edge-wait") || el.classList.contains("edge-spawn") || el.classList.contains("edge-trunk"))).toBe(false);
		const coordMessages = frame.messages.filter(m => m.from === COORD.id || m.to === COORD.id);
		expect(coordMessages.length).toBeGreaterThan(0);
		for (const msg of coordMessages) {
			expect(all.find(el => el.dataset.key === "message:" + msg.seq)).toBeUndefined();
		}

		// Peer-to-peer messages render direct curved .edge-peer arrows
		const peerMessages = frame.messages.filter(m => m.from !== COORD.id && m.to !== COORD.id && m.from !== m.to);
		expect(peerMessages.map(m => `${m.from}->${m.to}`)).toEqual(["S1->S2", "S2->S1"]);
		for (const message of peerMessages) {
			const group = all.find(el => el.dataset.key === "message:" + message.seq)!;
			expect(group).toBeDefined();
			expect(group.classList.contains("edge-peer")).toBe(true);
			const paths = walk(group).filter(el => el.tag === "path" && el.classList.contains("edge-line"));
			expect(paths.length).toBe(1);
			expect(paths[0].getAttribute("marker-end")).toBe("url(#arrow-peer)");
			const e = ends(paths[0].getAttribute("d")!);
			expect(near(e.start, star(message.from), 22)).toBe(true);
			expect(near(e.end, star(message.to), 22)).toBe(true);
		}
	});

	test("member cards show a short lede that expands to the full Markdown message instead of a clipped blob", async () => {
		const { renderSwarmHtml } = await import("../extensions/omp-swarm/ui.ts");
		const { SwarmStore } = await import(STATE);
		const store = new SwarmStore();
		store.registerMember(COORD);
		const longLine = "Scope: apps/web/src (Angular signal stores/services/components). " + "Find UI flow state per member workspace store and step routing. ".repeat(4);
		store.recordTaskBatch("Scout: lifecycle", [
			{ name: "DomainStates", agent: "scout", task: "Map lifecycle state fields\n- Scope: `libs/domain/src`, `prisma/schema.prisma`\n- Find: every status field in Zod schemas" },
			{ name: "WebStates", agent: "scout", task: longLine },
			{ name: "ShortTask", agent: "scout", task: "Streaming row 12" },
			{ name: "SliceSpec", agent: "synth", task: JSON.stringify({ id: "SliceSpec", agent: "synth", owns: ["extensions/omp-swarm/ui.ts", "[NEW] docs/x.md"], reads: [], symbols: [], invariants: [], tests: [], acceptance: "bun test tests/" }) },
		]);
		const frame = store.getSnapshot();
		const { document, api } = makeHarness(renderSwarmHtml());
		api.renderMembers(frame);
		const members = document.getElementById("members");
		const card = (name: string) => walk(members).find(el => el.tag === "article" && el.id === "member-" + name);
		const lede = (el?: FakeElement) => el ? walk(el).find(n => n.classes.has("msg-lede")) : undefined;
		const preview = (el?: FakeElement) => el ? walk(el).find(n => n.tag === "details" && n.classes.has("msg-details")) : undefined;

		// Multi-line Markdown: lede is the summary line; the disclosure renders the bullets as a list, untruncated.
		const domain = card("DomainStates");
		expect(lede(domain)?.textContent).toBe("Map lifecycle state fields");
		const domainDetails = preview(domain);
		const list = domainDetails ? walk(domainDetails).find(n => n.tag === "ul") : undefined;
		expect(list?.children.filter(c => c instanceof FakeElement).length).toBe(2);
		expect(domainDetails?.textContent).toContain("libs/domain/src");
		expect(domain?.textContent).not.toContain("…");

		// A long single line is kept whole (CSS clamps it) and is expandable.
		const web = card("WebStates");
		expect(lede(web)?.textContent).toBe(longLine.trim());
		expect(preview(web)).toBeDefined();
		expect(web?.textContent).not.toContain("…");

		// A short single line keeps the plain inline message with no disclosure.
		const short = card("ShortTask");
		expect(preview(short)).toBeUndefined();
		expect(short ? walk(short).find(n => n.classes.has("message"))?.textContent : undefined).toBe("Streaming row 12");

		// Slice JSON summarizes owned paths and shows pretty JSON in the disclosure.
		const slice = card("SliceSpec");
		expect(lede(slice)?.textContent).toBe("Owns: extensions/omp-swarm/ui.ts, [NEW] docs/x.md");
		const sliceDetails = preview(slice);
		expect(sliceDetails ? walk(sliceDetails).some(n => n.tag === "pre") : false).toBe(true);

		// Open state survives a re-render.
		if (domainDetails) {
			(domainDetails as unknown as { open: boolean }).open = true;
			domainDetails.trigger("toggle");
		}
		api.renderMembers(frame);
		expect((preview(card("DomainStates")) as unknown as { open?: boolean } | undefined)?.open).toBe(true);
	});

	test("retired constellation leaves keep their outcome glyph with a retired marker", async () => {
		const { renderSwarmHtml } = await import("../extensions/omp-swarm/ui.ts");
		const { SwarmStore } = await import(STATE);
		const store = new SwarmStore();
		store.registerMember(COORD);
		store.recordTaskBatch("Wave 1", [{ name: "S1", agent: "synth" }, { name: "S2", agent: "synth" }, { name: "S3", agent: "synth" }]);
		store.completeMember("S1", "ok");
		store.completeMember("S2", "bad", true);
		for (const id of ["S1", "S2", "S3"]) store.retireMember(id);
		const frame = store.getSnapshot();
		const member = (id: string) => frame.members.find(m => m.id === id)!;
		expect(member("S1")).toMatchObject({ status: "retired", outcome: "done" });
		expect(member("S2")).toMatchObject({ status: "retired", outcome: "blocked" });
		expect("outcome" in member("S3")).toBe(false);

		// Replay derives retirement from endedAt vs. the scrubbed moment; place retirement just before the last message.
		const moment = frame.messages.at(-1)!.timestamp;
		const replayed = { ...frame, members: frame.members.map(m => m.status === "retired" ? { ...m, endedAt: moment - 1 } : m) };
		for (const followLive of [true, false]) {
			const { document, api } = makeHarness(renderSwarmHtml());
			api.render(replayed, { view: "Network", followLive, cursor: frame.messages.length, selection: undefined });
			const all = walk(document.getElementById("graph-svg"));
			const star = (id: string) => {
				const group = all.find(el => el.dataset.key === "member:" + id)!;
				const nodes = walk(group);
				return {
					circle: nodes.find(el => el.tag === "circle" && el.classList.contains("member-star"))!,
					glyph: nodes.find(el => el.tag === "text" && el.classList.contains("star-glyph"))!.textContent.trim(),
					title: nodes.find(el => el.tag === "title")?.textContent ?? "",
					label: group.getAttribute("aria-label") ?? "",
				};
			};
			const expected = { S1: ["✓", "done", "Done, retired"], S2: ["✕", "blocked", "Blocked, retired"], S3: ["○", "retired", "Retired"] } as const;
			for (const [id, [glyph, status, text]] of Object.entries(expected)) {
				const shown = star(id);
				expect(shown.glyph).toBe(glyph);
				expect(shown.circle.getAttribute("data-status")).toBe(status);
				expect(shown.circle.getAttribute("data-retired")).toBe("true");
				expect(shown.label).toContain(text);
				expect(shown.title).toContain(text);
			}
			expect(star("S3").label).not.toContain(", retired");
		}
	});

	test("unassigned workers lane keeps its retired members' result", async () => {
		const { renderSwarmHtml } = await import("../extensions/omp-swarm/ui.ts");
		const { SwarmStore } = await import(STATE);
		const laneStar = (scenario: "done" | "blocked" | "mixed") => {
			const store = new SwarmStore();
			store.registerMember(COORD);
			for (const id of ["W1", "W2"]) store.registerMember({ id, name: id, role: "Worker", kind: "sub" });
			// "mixed": W1 is still working and W2 retired successfully after it; the lane must stay working.
			if (scenario !== "mixed") store.completeMember("W1", "ok");
			store.completeMember("W2", scenario === "blocked" ? "bad" : "ok", scenario === "blocked");
			for (const id of scenario === "mixed" ? ["W2"] : ["W1", "W2"]) store.retireMember(id);
			const frame = store.getSnapshot();
			const { document, api } = makeHarness(renderSwarmHtml());
			api.render(frame, { view: "Network", followLive: true, cursor: frame.messages.length, selection: undefined });
			const lane = walk(document.getElementById("graph-svg")).find(el => el.dataset.key === "lane:workers")!;
			expect(lane).toBeDefined();
			const nodes = walk(lane);
			return {
				status: nodes.find(el => el.tag === "circle" && el.classList.contains("lane-star"))!.getAttribute("data-status"),
				glyph: nodes.find(el => el.tag === "text" && el.classList.contains("star-glyph"))!.textContent.trim(),
			};
		};
		const done = laneStar("done");
		expect(done.status).toBe("done");
		expect(done.glyph).toBe("✓");
		expect(laneStar("blocked").status).toBe("blocked");
		expect(laneStar("mixed").status).toBe("working");
	});

	test("member stars flag live attention and the status key matches the graph", async () => {
		const { renderSwarmHtml } = await import("../extensions/omp-swarm/ui.ts");
		const { SwarmStore } = await import(STATE);
		const store = new SwarmStore();
		store.registerMember(COORD);
		store.recordTaskBatch("Wave 1", ["S1", "S2", "S3"].map(name => ({ name, agent: "synth" })));
		store.recordAgentMessage(COORD.id, "S1", "Fix it", "owner-edit");
		const frame = store.getSnapshot();
		expect(frame.attention).toContainEqual(expect.objectContaining({ kind: "decision", memberId: "S1" }));
		const stuckItem = { id: "stuck-x", kind: "stuck", severity: "high", title: "@S2 may be stuck", why: "", memberId: "S2", seq: null, threadId: null };
		frame.attention.push(stuckItem);

		const starsFor = (followLive: boolean, shown = frame) => {
			const { document, api } = makeHarness(renderSwarmHtml());
			api.render(shown, { view: "Network", followLive, cursor: frame.messages.length, selection: undefined });
			const all = walk(document.getElementById("graph-svg"));
			const star = (id: string) => {
				const group = all.find(el => el.dataset.key === "member:" + id)!;
				const nodes = walk(group);
				return {
					status: nodes.find(el => el.tag === "circle" && el.classList.contains("member-star"))!.getAttribute("data-status"),
					glyph: nodes.find(el => el.tag === "text" && el.classList.contains("star-glyph"))!.textContent.trim(),
					label: group.getAttribute("aria-label") ?? "",
				};
			};
			return { document, star };
		};

		const live = starsFor(true);
		expect(live.star("S1").glyph).toBe("▲");
		expect(live.star("S1").status).toBe("decision");
		expect(live.star("S1").label).toContain("Working, awaiting reply");
		expect(live.star("S2").glyph).toBe("✕");
		expect(live.star("S2").status).toBe("stuck");
		expect(live.star("S2").label).toContain("Working, may be stuck");
		expect(live.star("S3").glyph).toBe("●");
		expect(live.star("S3").status).toBe("working");

		// A member with both items (state sorts decision before stuck) shows stuck.
		const both = starsFor(true, { ...frame, attention: [...frame.attention, { ...stuckItem, id: "stuck-s1", memberId: "S1" }] }).star("S1");
		expect(both.glyph).toBe("✕");
		expect(both.status).toBe("stuck");
		expect(both.label).toContain("Working, may be stuck");

		// Replay has no attention history, so flags never show with Live off.
		expect(starsFor(false).star("S1").glyph).toBe("●");

		const key = walk(live.document.getElementById("status-key"));
		expect(key.some(el => el.dataset.status === "waiting")).toBe(false);
		const retired = key.filter(el => el.dataset.retired === "true");
		expect(retired.length).toBe(1);
		expect(retired[0].textContent).toContain("Retired (dashed outline");
		expect(retired[0].dataset.status).toBe("done");
		expect(key.find(el => el.textContent.includes("Decision / awaiting reply") && el.dataset.status)?.dataset.status).toBe("decision");
	});

	test("member Mentions and selected detail explain a live stall flag", async () => {
		const { renderSwarmHtml } = await import("../extensions/omp-swarm/ui.ts");
		const { SwarmStore } = await import(STATE);
		const store = new SwarmStore();
		store.registerMember(COORD);
		store.recordTaskBatch("Wave 1", ["S1", "S2"].map(name => ({ name, agent: "synth" })));
		const frame = store.getSnapshot();
		const base = frame.messages.at(-1)!;
		const notice = (seq: number, id: string) => ({
			seq, timestamp: base.timestamp + seq, from: "monitor", to: COORD.id, tag: "stall" as const,
			text: `@${id} has not sent an update (last #${base.seq}).`, jsonPayload: null, threadId: base.threadId, subjectId: id,
		});
		const s1Notice = notice(base.seq + 1, "S1");
		const s2Notice = notice(base.seq + 2, "S2");
		frame.messages.push(s1Notice, s2Notice);
		frame.attention.push({ id: `stuck-${s1Notice.seq}`, kind: "stuck", severity: "high", title: "@S1 may be stuck",
			why: s1Notice.text, memberId: "S1", seq: s1Notice.seq, threadId: base.threadId });

		const { document, api } = makeHarness(renderSwarmHtml());
		api.render(frame, { view: "Mentions", followLive: true, cursor: frame.messages.length, selection: { kind: "member", id: "S1" } });
		const keys = walk(document.getElementById("mention-items")).map(el => el.dataset.key).filter(Boolean);
		expect(keys).toContain(String(s1Notice.seq));
		expect(keys).not.toContain(String(s2Notice.seq));

		const detail = walk(document.getElementById("graph-detail"));
		const text = document.getElementById("graph-detail").textContent;
		expect(text).toContain("May be stuck");
		expect(text).toContain("has not sent an update");
		expect(detail.some(el => el.tag === "button" && el.textContent === `Show #${s1Notice.seq}`)).toBe(true);

		api.render(frame, { view: "Mentions", followLive: true, cursor: frame.messages.length, selection: { kind: "member", id: "S2" } });
		expect(document.getElementById("graph-detail").textContent).not.toContain("May be stuck");
	});
});
