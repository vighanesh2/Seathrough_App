"use client";

import { useEffect, useMemo } from "react";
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
import type {
  VibeKnowDatabaseSchema,
  VibeKnowDbTable,
} from "@/lib/vibe-know/types";
import { cn } from "@/lib/utils";

type TableNodeData = {
  table: VibeKnowDbTable;
  selected: boolean;
};

function TableCard({ data }: NodeProps) {
  const d = data as TableNodeData;
  const fields = d.table.fields.slice(0, 8);
  const more = d.table.fields.length - fields.length;

  return (
    <div
      className={cn(
        "w-[220px] overflow-hidden rounded-lg border bg-white text-left shadow-[0_1px_0_rgba(0,0,0,0.04)]",
        d.selected ? "border-[#171717]" : "border-[#e8e8e8]",
      )}
    >
      <Handle
        type="target"
        position={Position.Left}
        className="!h-2 !w-2 !border-0 !bg-[#a3a3a3]"
      />
      <div className="border-b border-[#e8e8e8] bg-[#fafafa] px-3 py-2">
        <p className="truncate text-[13px] font-medium text-[#171717]">
          {d.table.name}
        </p>
        <p className="text-[10px] text-[#737373]">
          {d.table.fields.length} column{d.table.fields.length === 1 ? "" : "s"}
        </p>
      </div>
      <ul className="divide-y divide-[#f0f0f0]">
        {fields.map((field) => (
          <li
            key={field.name}
            className="flex items-center justify-between gap-2 px-3 py-1.5"
          >
            <span className="truncate text-[11px] font-medium text-[#171717]">
              {field.isId ? (
                <span className="mr-1 font-mono text-[9px] text-[#737373]">
                  PK
                </span>
              ) : null}
              {field.name}
            </span>
            <span className="shrink-0 font-mono text-[10px] text-[#737373]">
              {field.type}
              {field.optional ? "?" : ""}
            </span>
          </li>
        ))}
        {more > 0 ? (
          <li className="px-3 py-1.5 text-[10px] text-[#a3a3a3]">
            +{more} more
          </li>
        ) : null}
      </ul>
      <Handle
        type="source"
        position={Position.Right}
        className="!h-2 !w-2 !border-0 !bg-[#a3a3a3]"
      />
    </div>
  );
}

const nodeTypes = { dbTable: TableCard };

function layout(
  schema: VibeKnowDatabaseSchema,
  selectedId: string | null,
): { nodes: Node[]; edges: Edge[] } {
  const cols = Math.max(2, Math.ceil(Math.sqrt(schema.tables.length || 1)));
  const nodes: Node[] = schema.tables.map((table, index) => {
    const col = index % cols;
    const row = Math.floor(index / cols);
    return {
      id: table.id,
      type: "dbTable",
      position: { x: 40 + col * 280, y: 40 + row * 260 },
      data: { table, selected: selectedId === table.id } satisfies TableNodeData,
      draggable: true,
    };
  });

  const edges: Edge[] = schema.relations.map((rel) => ({
    id: rel.id,
    source: rel.fromTable,
    target: rel.toTable,
    label: rel.fromField,
    style: { stroke: "#d4d4d4", strokeWidth: 1.2 },
    labelStyle: { fill: "#737373", fontSize: 9 },
    labelBgStyle: { fill: "#fafafa", fillOpacity: 0.95 },
    markerEnd: {
      type: MarkerType.ArrowClosed,
      color: "#a3a3a3",
      width: 12,
      height: 12,
    },
  }));

  return { nodes, edges };
}

type Props = {
  schema: VibeKnowDatabaseSchema;
  selectedTableId: string | null;
  onSelectTable: (id: string) => void;
};

function CanvasInner({ schema, selectedTableId, onSelectTable }: Props) {
  const seed = useMemo(
    () => layout(schema, selectedTableId),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [schema.tables.map((t) => t.id).join(",")],
  );
  const [nodes, setNodes, onNodesChange] = useNodesState(seed.nodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState(seed.edges);
  const { fitView } = useReactFlow();
  const schemaKey = schema.tables.map((t) => t.id).join(",");

  useEffect(() => {
    const next = layout(schema, selectedTableId);
    setNodes(next.nodes);
    setEdges(next.edges);
  }, [schema, selectedTableId, setNodes, setEdges]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      void fitView({ padding: 0.18, duration: 280 });
    }, 60);
    return () => window.clearTimeout(t);
  }, [schemaKey, fitView]);

  if (!schema.tables.length) {
    return (
      <div className="flex h-full min-h-[420px] items-center justify-center px-6 text-center">
        <div>
          <p className="text-[14px] font-medium text-[#171717]">
            No tables found yet
          </p>
          <p className="mt-1 max-w-sm text-[12px] text-[#737373]">
            We look for SQL migrations, Prisma schemas, and similar files in the
            repo. None showed up in this snapshot.
          </p>
        </div>
      </div>
    );
  }

  return (
    <ReactFlow
      nodes={nodes}
      edges={edges}
      onNodesChange={onNodesChange}
      onEdgesChange={onEdgesChange}
      nodeTypes={nodeTypes}
      minZoom={0.25}
      maxZoom={1.4}
      nodesConnectable={false}
      onNodeClick={(_, node) => onSelectTable(node.id)}
      proOptions={{ hideAttribution: true }}
      className="bg-[#fafafa]"
    >
      <Background color="#e5e5e5" gap={20} size={1} />
      <Controls
        showInteractive={false}
        className="!overflow-hidden !rounded-lg !border-[#e8e8e8] !bg-white [&>button]:!border-[#e8e8e8] [&>button]:!bg-white [&>button]:!text-[#404040]"
      />
    </ReactFlow>
  );
}

export function DatabaseSchemaCanvas(props: Props) {
  return (
    <div className="relative h-full min-h-[480px] w-full overflow-hidden">
      <ReactFlowProvider>
        <CanvasInner {...props} />
      </ReactFlowProvider>
      {props.schema.tables.length ? (
        <p className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full border border-[#e8e8e8] bg-white/95 px-3 py-1.5 text-[11px] text-[#737373]">
          {props.schema.tables.length} table
          {props.schema.tables.length === 1 ? "" : "s"}
          {props.schema.provider ? ` · ${props.schema.provider}` : ""}
          {props.schema.origin && props.schema.origin !== "none"
            ? ` · from ${props.schema.origin}`
            : ""}
        </p>
      ) : null}
    </div>
  );
}
