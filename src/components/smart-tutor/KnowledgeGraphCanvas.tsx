"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Background,
  Controls,
  MarkerType,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  type Edge,
  type Node,
  type NodeProps,
  Handle,
  Position,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import type { KgEdge, KgNode } from "@/lib/graph-rag/types";

const KIND_COLOR: Record<string, string> = {
  concept: "#1d4f6e",
  fact: "#2f6b4f",
  example: "#6b4a1d",
  misconception: "#8b3a3a",
  note: "#5a2d6b",
};

function KgBox({ data }: NodeProps) {
  const d = data as {
    label: string;
    summary: string;
    kind: string;
    source: string;
    similarity?: number;
  };
  return (
    <div
      className="min-w-[160px] max-w-[240px] rounded-lg border bg-white px-3 py-2 shadow-sm"
      style={{ borderColor: KIND_COLOR[d.kind] ?? "#94a3b8" }}
    >
      <Handle type="target" position={Position.Left} className="!bg-[#94a3b8]" />
      <div className="flex items-center justify-between gap-2">
        <span
          className="rounded px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-white"
          style={{ background: KIND_COLOR[d.kind] ?? "#64748b" }}
        >
          {d.kind}
        </span>
        <span className="text-[10px] uppercase tracking-wide text-[#7a8fa3]">
          {d.source}
        </span>
      </div>
      <p className="mt-1.5 text-sm font-semibold text-[#17324a]">{d.label}</p>
      <p className="mt-0.5 line-clamp-3 text-[11px] text-[#5a7388]">
        {d.summary}
      </p>
      {typeof d.similarity === "number" ? (
        <p className="mt-1 text-[10px] text-[#7a8fa3]">
          similarity {d.similarity.toFixed(2)}
        </p>
      ) : null}
      <Handle type="source" position={Position.Right} className="!bg-[#94a3b8]" />
    </div>
  );
}

const nodeTypes = { kgBox: KgBox };

function layoutNodes(nodes: KgNode[]): Node[] {
  const columns: Record<string, number> = {
    concept: 0,
    fact: 1,
    example: 2,
    misconception: 1,
    note: 2,
  };
  const colCount = [0, 0, 0];
  return nodes.map((n) => {
    const col = columns[n.kind] ?? 0;
    const row = colCount[col] ?? 0;
    colCount[col] = row + 1;
    return {
      id: n.id,
      type: "kgBox",
      position: { x: col * 280, y: row * 140 },
      data: {
        label: n.label,
        summary: n.summary,
        kind: n.kind,
        source: n.source,
        similarity: n.similarity,
      },
    };
  });
}

function toFlowEdges(edges: KgEdge[], nodes: KgNode[]): Edge[] {
  const ids = new Set(nodes.map((n) => n.id));
  return edges
    .filter((e) => ids.has(e.fromNodeId) && ids.has(e.toNodeId))
    .map((e) => ({
      id: e.id,
      source: e.fromNodeId,
      target: e.toNodeId,
      label: e.relation.replace(/_/g, " "),
      markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16 },
      style: { stroke: "#94a3b8" },
      labelStyle: { fill: "#5a7388", fontSize: 10 },
    }));
}

function CanvasInner({
  nodes: kgNodes,
  edges: kgEdges,
  onSelect,
}: {
  nodes: KgNode[];
  edges: KgEdge[];
  onSelect: (node: KgNode | null) => void;
}) {
  const initialNodes = useMemo(() => layoutNodes(kgNodes), [kgNodes]);
  const initialEdges = useMemo(
    () => toFlowEdges(kgEdges, kgNodes),
    [kgEdges, kgNodes],
  );
  const [nodes, setNodes, onNodesChange] = useNodesState(initialNodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState(initialEdges);

  useEffect(() => {
    setNodes(layoutNodes(kgNodes));
    setEdges(toFlowEdges(kgEdges, kgNodes));
  }, [kgNodes, kgEdges, setNodes, setEdges]);

  return (
    <ReactFlow
      nodes={nodes}
      edges={edges}
      onNodesChange={onNodesChange}
      onEdgesChange={onEdgesChange}
      nodeTypes={nodeTypes}
      fitView
      minZoom={0.3}
      onNodeClick={(_, node) => {
        const found = kgNodes.find((n) => n.id === node.id) ?? null;
        onSelect(found);
      }}
      onPaneClick={() => onSelect(null)}
    >
      <Background gap={18} size={1} color="#d7e2ec" />
      <Controls />
      <MiniMap
        nodeStrokeWidth={2}
        pannable
        zoomable
        style={{ background: "#f4f8fb" }}
      />
    </ReactFlow>
  );
}

export function KnowledgeGraphCanvas({
  nodes,
  edges,
}: {
  nodes: KgNode[];
  edges: KgEdge[];
}) {
  const [selected, setSelected] = useState<KgNode | null>(null);
  const related = useMemo(() => {
    if (!selected) return [];
    return edges.filter(
      (e) => e.fromNodeId === selected.id || e.toNodeId === selected.id,
    );
  }, [edges, selected]);

  if (nodes.length === 0) {
    return null;
  }

  return (
    <div className="grid min-h-[520px] gap-4 lg:grid-cols-[1fr_280px]">
      <div className="h-[520px] overflow-hidden rounded-xl border border-[#d7e2ec] bg-[#f7fafc]">
        <ReactFlowProvider>
          <CanvasInner
            nodes={nodes}
            edges={edges}
            onSelect={setSelected}
          />
        </ReactFlowProvider>
      </div>
      <aside className="rounded-xl border border-[#d7e2ec] bg-white p-4">
        {selected ? (
          <>
            <p className="text-[11px] font-medium uppercase tracking-wide text-[#7a8fa3]">
              {selected.kind} · {selected.source}
            </p>
            <h2 className="mt-1 text-lg font-semibold text-[#17324a]">
              {selected.label}
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-[#3d556a]">
              {selected.summary || "No summary yet."}
            </p>
            {related.length > 0 ? (
              <div className="mt-4 space-y-2">
                <p className="text-[11px] font-medium uppercase tracking-wide text-[#7a8fa3]">
                  Relations
                </p>
                {related.map((e) => {
                  const otherId =
                    e.fromNodeId === selected.id ? e.toNodeId : e.fromNodeId;
                  const other =
                    nodes.find((n) => n.id === otherId)?.label ?? otherId;
                  const dir =
                    e.fromNodeId === selected.id
                      ? `→ ${e.relation.replace(/_/g, " ")} →`
                      : `← ${e.relation.replace(/_/g, " ")} ←`;
                  return (
                    <div
                      key={e.id}
                      className="rounded-lg border border-[#e6eef5] bg-[#f7fafc] px-2.5 py-2 text-xs text-[#3d556a]"
                    >
                      <p className="font-medium text-[#17324a]">
                        {dir} {other}
                      </p>
                      {e.evidence ? (
                        <p className="mt-1 text-[#5a7388]">{e.evidence}</p>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            ) : null}
          </>
        ) : (
          <p className="text-sm text-[#5a7388]">
            Click a node to read its summary and linked evidence.
          </p>
        )}
      </aside>
    </div>
  );
}
