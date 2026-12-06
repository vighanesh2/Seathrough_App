"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Background,
  Controls,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import {
  brandsFor,
  canvasEdges,
  canvasLayers,
  nodeOrderForView,
  positionFor,
  shapeFor,
  storyCaptions,
  type BrandMark,
  type CanvasNodeData,
} from "@/lib/vibe-know/canvasLayout";
import { FRIENDLY_TITLE } from "@/lib/vibe-know/friendly";
import type {
  VibeKnowEdge,
  VibeKnowLayer,
  VibeKnowLayerId,
  VibeKnowStory,
  VibeKnowView,
  VibeKnowViewId,
} from "@/lib/vibe-know/types";
import { cn } from "@/lib/utils";

const BRAND_LABEL: Record<BrandMark, string> = {
  stripe: "Stripe",
  openai: "OpenAI",
  supabase: "Supabase",
  email: "Email",
  browser: "Browser",
};

function BrandChips({ brands }: { brands: BrandMark[] }) {
  if (!brands.length) return null;
  return (
    <div className="mt-1.5 flex flex-wrap gap-1">
      {brands.map((b) => (
        <span
          key={b}
          className="rounded-md border border-[#e4e4e7] bg-[#fafafa] px-1.5 py-0.5 text-[9px] font-medium text-[#52525b]"
        >
          {BRAND_LABEL[b]}
        </span>
      ))}
    </div>
  );
}

function StationNode({ data }: NodeProps) {
  const d = data as CanvasNodeData;

  return (
    <div
      className={cn(
        "relative w-[172px] rounded-xl border bg-white px-3 py-2.5 text-left transition duration-200",
        d.dimmed && "opacity-30",
        d.hot || d.selected
          ? "border-[#16161a] shadow-[0_1px_0_rgba(22,22,26,0.06),0_8px_24px_rgba(22,22,26,0.08)]"
          : "border-[#e4e4e7] shadow-[0_1px_0_rgba(22,22,26,0.04)]",
      )}
    >
      <Handle
        type="target"
        position={Position.Top}
        className="!h-2 !w-2 !border-0 !bg-[#a1a1aa]"
      />
      {d.stepIndex != null ? (
        <span className="absolute -top-2.5 -left-2.5 flex size-6 items-center justify-center rounded-full bg-[#16161a] text-[11px] font-bold text-white">
          {d.stepIndex}
        </span>
      ) : null}
      <p className="text-[13px] font-semibold tracking-[-0.02em] text-[#16161a]">
        {d.title}
      </p>
      <p className="mt-0.5 line-clamp-2 text-[10px] leading-snug text-[#71717a]">
        {d.summary}
      </p>
      <BrandChips brands={d.brands} />
      <Handle
        type="source"
        position={Position.Bottom}
        className="!h-2 !w-2 !border-0 !bg-[#a1a1aa]"
      />
    </div>
  );
}

const nodeTypes = { station: StationNode };

function buildNodes(input: {
  layers: VibeKnowLayer[];
  activeId: VibeKnowLayerId | null;
  hotId: VibeKnowLayerId | null;
  stepKey: string; // "id:1|id:2"
  positions?: Map<string, { x: number; y: number }>;
}): Node[] {
  const stepMap = new Map<VibeKnowLayerId, number>();
  if (input.stepKey) {
    for (const part of input.stepKey.split("|")) {
      const [id, n] = part.split(":");
      if (id && n) stepMap.set(id as VibeKnowLayerId, Number(n));
    }
  }

  return input.layers.map((layer, index) => {
    const data: CanvasNodeData = {
      id: layer.id,
      title: FRIENDLY_TITLE[layer.id],
      summary: layer.summary,
      tone: layer.tone,
      shape: shapeFor(layer.id),
      brands: brandsFor(layer),
      selected: input.activeId === layer.id,
      dimmed: false,
      hot: input.hotId === layer.id,
      stepIndex: stepMap.get(layer.id) ?? null,
    };
    const pos =
      input.positions?.get(layer.id) ?? positionFor(layer.id, index);
    return {
      id: layer.id,
      type: "station",
      position: pos,
      data,
      draggable: true,
    };
  });
}

function buildEdges(input: {
  edges: VibeKnowEdge[];
  hotFrom: VibeKnowLayerId | null;
  hotTo: VibeKnowLayerId | null;
  pathKey: string;
}): Edge[] {
  const pathPairs = new Set(
    input.pathKey ? input.pathKey.split("|") : [],
  );
  return input.edges.map((e) => {
    const key = `${e.from}->${e.to}`;
    const onPath = pathPairs.has(key);
    const hot = input.hotFrom === e.from && input.hotTo === e.to;
    const color = hot ? "#16161a" : onPath ? "#3f3f46" : "#d4d4d8";
    return {
      id: key,
      source: e.from,
      target: e.to,
      label: e.label === "story" ? undefined : e.label,
      animated: hot || onPath,
      style: {
        stroke: color,
        strokeWidth: hot ? 2.25 : onPath ? 1.75 : 1.1,
        opacity: hot || onPath ? 1 : 0.7,
      },
      labelStyle: { fill: "#71717a", fontSize: 9 },
      labelBgStyle: { fill: "#f7f7f8", fillOpacity: 0.95 },
      markerEnd: {
        type: MarkerType.ArrowClosed,
        color,
        width: 14,
        height: 14,
      },
    };
  });
}

type Props = {
  layers: VibeKnowLayer[];
  edges: VibeKnowEdge[];
  views: VibeKnowView[];
  viewId: VibeKnowViewId;
  stories: VibeKnowStory[];
  activeId: VibeKnowLayerId | null;
  onSelect: (id: VibeKnowLayerId) => void;
  playingStoryId: string | null;
  playStep: number;
};

function CanvasInner({
  layers,
  edges,
  views,
  viewId,
  stories,
  activeId,
  onSelect,
  playingStoryId,
  playStep,
}: Props) {
  const order = useMemo(
    () => nodeOrderForView(viewId, views),
    [viewId, views],
  );
  const world = useMemo(
    () => canvasLayers(layers, order),
    [layers, order],
  );
  const worldIdKey = useMemo(
    () => `${viewId}:${world.map((l) => l.id).join(",")}`,
    [viewId, world],
  );
  const worldIds = useMemo(
    () => new Set(world.map((l) => l.id)),
    [world],
  );
  const links = useMemo(
    () => canvasEdges(edges, worldIds),
    [edges, worldIds],
  );

  const stepIdsKey = useMemo(() => {
    const story = stories.find((s) => s.id === playingStoryId);
    if (!story) return "";
    return story.steps.filter((id) => worldIds.has(id)).join(",");
  }, [stories, playingStoryId, worldIds]);

  const steps = useMemo(
    () =>
      stepIdsKey
        ? (stepIdsKey.split(",") as VibeKnowLayerId[])
        : ([] as VibeKnowLayerId[]),
    [stepIdsKey],
  );

  const hotId = steps[playStep] ?? null;
  const prevId = playStep > 0 ? steps[playStep - 1] ?? null : null;

  const stepKey = useMemo(
    () => steps.map((id, i) => `${id}:${i + 1}`).join("|"),
    [steps],
  );
  const pathKey = useMemo(() => {
    const parts: string[] = [];
    for (let i = 0; i < steps.length - 1; i++) {
      parts.push(`${steps[i]}->${steps[i + 1]}`);
    }
    return parts.join("|");
  }, [steps]);

  const edgesForCanvas = useMemo(() => {
    const byKey = new Map(links.map((e) => [`${e.from}->${e.to}`, e]));
    if (pathKey) {
      for (const key of pathKey.split("|")) {
        if (!key || byKey.has(key)) continue;
        const [from, to] = key.split("->") as [VibeKnowLayerId, VibeKnowLayerId];
        byKey.set(key, { from, to, label: "story" });
      }
    }
    return [...byKey.values()];
  }, [links, pathKey]);

  const seedNodes = useMemo(
    () =>
      buildNodes({
        layers: world,
        activeId: null,
        hotId: null,
        stepKey: "",
      }),
    // Only reseed when the view / world membership changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [worldIdKey],
  );
  const seedEdges = useMemo(
    () =>
      buildEdges({
        edges: edgesForCanvas,
        hotFrom: null,
        hotTo: null,
        pathKey: "",
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [worldIdKey],
  );

  const [rfNodes, setNodes, onNodesChange] = useNodesState(seedNodes);
  const [rfEdges, setEdges, onEdgesChange] = useEdgesState(seedEdges);
  const { fitView } = useReactFlow();
  const fittedKey = useRef<string>("");
  const layoutKeyRef = useRef(worldIdKey);

  // Sync highlight / view membership. Keep drag positions only within the same view.
  useEffect(() => {
    const viewChanged = layoutKeyRef.current !== worldIdKey;
    layoutKeyRef.current = worldIdKey;
    setNodes((prev) => {
      const positions = viewChanged
        ? undefined
        : new Map(prev.map((n) => [n.id, n.position] as const));
      const next = buildNodes({
        layers: world,
        activeId,
        hotId,
        stepKey,
        positions,
      });
      if (
        !viewChanged &&
        prev.length === next.length &&
        prev.every((n, i) => {
          const m = next[i]!;
          const a = n.data as CanvasNodeData;
          const b = m.data as CanvasNodeData;
          return (
            n.id === m.id &&
            a.selected === b.selected &&
            a.hot === b.hot &&
            a.stepIndex === b.stepIndex
          );
        })
      ) {
        return prev;
      }
      return next;
    });
  }, [world, worldIdKey, activeId, hotId, stepKey, setNodes]);

  useEffect(() => {
    setEdges(
      buildEdges({
        edges: edgesForCanvas,
        hotFrom: prevId,
        hotTo: hotId,
        pathKey,
      }),
    );
  }, [edgesForCanvas, prevId, hotId, pathKey, setEdges]);

  useEffect(() => {
    if (!worldIdKey || fittedKey.current === worldIdKey) return;
    fittedKey.current = worldIdKey;
    const t = window.setTimeout(() => {
      void fitView({ padding: 0.2, duration: 300 });
    }, 80);
    return () => window.clearTimeout(t);
  }, [worldIdKey, fitView]);

  return (
    <ReactFlow
      nodes={rfNodes}
      edges={rfEdges}
      onNodesChange={onNodesChange}
      onEdgesChange={onEdgesChange}
      nodeTypes={nodeTypes}
      minZoom={0.35}
      maxZoom={1.4}
      nodesDraggable
      nodesConnectable={false}
      elementsSelectable
      onNodeClick={(_, node) => onSelect(node.id as VibeKnowLayerId)}
      proOptions={{ hideAttribution: true }}
      className="bg-[#f7f7f8]"
    >
      <Background color="#d4d4d8" gap={22} size={1} />
      <Controls
        showInteractive={false}
        className="!overflow-hidden !rounded-xl !border-[#e4e4e7] !bg-white !shadow-sm [&>button]:!border-[#e4e4e7] [&>button]:!bg-white [&>button]:!text-[#3f3f46]"
      />
    </ReactFlow>
  );
}

export function SystemMapCanvas(props: Props) {
  const stepIdsKey = useMemo(() => {
    const story = props.stories.find((s) => s.id === props.playingStoryId);
    if (!story) return "";
    const world = new Set(canvasLayers(props.layers).map((l) => l.id));
    return story.steps.filter((id) => world.has(id)).join(",");
  }, [props.stories, props.playingStoryId, props.layers]);

  const steps = useMemo(
    () =>
      stepIdsKey
        ? (stepIdsKey.split(",") as VibeKnowLayerId[])
        : ([] as VibeKnowLayerId[]),
    [stepIdsKey],
  );
  const captions = storyCaptions(steps);
  const caption = captions[props.playStep] ?? null;

  return (
    <div className="relative h-full min-h-[480px] w-full overflow-hidden">
      <ReactFlowProvider>
        <CanvasInner {...props} />
      </ReactFlowProvider>
      {caption ? (
        <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center px-4">
          <p className="rounded-full border border-[#e4e4e7] bg-white/95 px-4 py-2 text-[13px] font-medium text-[#16161a] shadow-sm backdrop-blur">
            <span className="mr-2 text-[#71717a]">
              {props.playStep + 1}/{steps.length}
            </span>
            {caption}
          </p>
        </div>
      ) : null}
    </div>
  );
}

/** Hook-friendly story player used by the overview chrome. */
export function useStoryPlayer(
  stories: VibeKnowStory[],
  onSelect: (id: VibeKnowLayerId) => void,
) {
  const [playingStoryId, setPlayingStoryId] = useState<string | null>(null);
  const [playStep, setPlayStep] = useState(0);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const storiesKey = stories.map((s) => s.id).join(",");

  useEffect(() => {
    if (!playingStoryId) return;
    const story = stories.find((s) => s.id === playingStoryId);
    if (!story?.steps.length) return;
    const id = story.steps[playStep];
    if (id) onSelectRef.current(id);
    if (playStep >= story.steps.length - 1) return;
    const t = window.setTimeout(() => setPlayStep((s) => s + 1), 1400);
    return () => window.clearTimeout(t);
    // storiesKey stands in for stories identity
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playingStoryId, playStep, storiesKey]);

  function play(storyId: string) {
    setPlayingStoryId(storyId);
    setPlayStep(0);
  }

  function stop() {
    setPlayingStoryId(null);
    setPlayStep(0);
  }

  return { playingStoryId, playStep, play, stop };
}
