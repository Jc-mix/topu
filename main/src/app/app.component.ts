import { CommonModule } from '@angular/common';
import { Component, OnInit } from '@angular/core';

type GroupId = 'group-a' | 'group-b' | 'group-c';
type NodeStatus = 'normal' | 'error';
type LayerLayout = 'full' | 'split' | 'nested';

interface NodeInstance {
  id: string;
  name: string;
  status: NodeStatus;
  load: number;
  maxModuleWeight: number;
  x: number;
  y: number;
}

interface TopologyGroup {
  id: GroupId;
  title: string;
  subtitle: string;
  type: string;
  count: number;
  x: number;
  y: number;
  width: number;
  height: number;
  status: NodeStatus;
  nodes: NodeInstance[];
  layers: BusinessLayer[];
}

interface InstanceEdge {
  id: string;
  source: string;
  target: string;
  sourceGroup: GroupId;
  targetGroup: GroupId;
  weight: number;
  label: string;
  status: NodeStatus;
}

interface DisplayInstanceEdge extends InstanceEdge {
  sourceNode: NodeInstance;
  targetNode: NodeInstance;
  labelOffsetIndex: number;
}

interface BusinessLayer {
  id: string;
  name: string;
  weight: number;
  status: NodeStatus;
  layout: LayerLayout;
  note: string;
  children?: BusinessLayer[];
}

interface MockTopologyNode {
  id: string;
  name: string;
  load: number;
  maxModuleWeight: number;
}

interface MockTopologyEdge {
  source: string;
  target: string;
  weight: number;
}

interface MockTopologyData {
  nodes: MockTopologyNode[];
  edges: MockTopologyEdge[];
}

type NodeLayerWeightMap = Record<string, Record<string, number>>;

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './app.component.html',
  styleUrl: './app.component.css'
})
export class AppComponent implements OnInit {
  readonly viewBox = '0 0 1600 760';
  readonly nodeIconPath = 'icons/集群节点-bak.svg';
  private readonly moduleWeightLimit = 0.9;
  groups: TopologyGroup[] = [];
  edges: InstanceEdge[] = [];
  nodeLayerWeights: NodeLayerWeightMap = {};

  selectedGroup: TopologyGroup | null = null;
  selectedInstance: NodeInstance | null = null;
  hoveredInstance: NodeInstance | null = null;
  tooltipX = 0;
  tooltipY = 0;
  focusedNodeId = '';
  selectedEdgeId = '';
  private draggedNode: NodeInstance | null = null;
  private dragMoved = false;
  private dragOffsetX = 0;
  private dragOffsetY = 0;
  private dragStartX = 0;
  private dragStartY = 0;

  ngOnInit(): void {
    void this.loadTopologyData();
  }

  get selectedLayers(): BusinessLayer[] {
    if (!this.selectedGroup) {
      return [];
    }

    const layers = this.selectedInstance
      ? this.selectedGroup.layers.map((layer) => this.layerForSelectedInstance(layer))
      : this.selectedGroup.layers;

    return layers.map((layer) => this.normalizeLayerStatus(layer));
  }

  openGroup(group: TopologyGroup): void {
    this.selectedGroup = group;
    this.selectedInstance = null;
  }

  openInstance(group: TopologyGroup, node: NodeInstance): void {
    this.selectedGroup = group;
    this.selectedInstance = node;
    this.focusedNodeId = node.id;
  }

  startNodeDrag(event: PointerEvent, group: TopologyGroup, node: NodeInstance): void {
    event.preventDefault();
    event.stopPropagation();
    this.hideNodeTooltip();
    this.draggedNode = node;
    this.dragMoved = false;
    this.focusedNodeId = node.id;

    const position = this.svgPointFromPointer(event);
    if (position) {
      this.dragOffsetX = position.x - node.x;
      this.dragOffsetY = position.y - node.y;
      this.dragStartX = position.x;
      this.dragStartY = position.y;
    }

    const captureTarget = event.currentTarget as Element;
    captureTarget.setPointerCapture(event.pointerId);
  }

  dragNode(event: PointerEvent): void {
    if (!this.draggedNode) {
      return;
    }

    const position = this.svgPointFromPointer(event);
    if (!position) {
      return;
    }

    const bounds = this.nodeBounds();
    const nextX = position.x - this.dragOffsetX;
    const nextY = position.y - this.dragOffsetY;

    this.draggedNode.x = this.clamp(nextX, bounds.minX, bounds.maxX);
    this.draggedNode.y = this.clamp(nextY, bounds.minY, bounds.maxY);

    const movedX = position.x - this.dragStartX;
    const movedY = position.y - this.dragStartY;
    this.dragMoved = Math.hypot(movedX, movedY) > 3;
  }

  endNodeDrag(): void {
    this.draggedNode = null;
    this.focusedNodeId = '';
  }

  handleInstanceClick(event: MouseEvent, group: TopologyGroup, node: NodeInstance): void {
    event.stopPropagation();
    if (this.dragMoved) {
      this.dragMoved = false;
      return;
    }
    this.openInstance(group, node);
  }

  showNodeTooltip(event: PointerEvent, node: NodeInstance): void {
    this.hoveredInstance = node;
    this.moveNodeTooltip(event);
  }

  moveNodeTooltip(event: PointerEvent): void {
    this.tooltipX = event.clientX + 14;
    this.tooltipY = event.clientY + 14;
  }

  hideNodeTooltip(): void {
    this.hoveredInstance = null;
  }

  clearNodeFocus(): void {
    this.focusedNodeId = '';
    this.hideNodeTooltip();
  }

  closeLayerPanel(): void {
    this.selectedGroup = null;
    this.selectedInstance = null;
  }

  selectEdge(event: MouseEvent, edge: InstanceEdge): void {
    event.stopPropagation();
    this.selectedEdgeId = this.selectedEdgeId === edge.id ? '' : edge.id;
  }

  clearEdgeSelection(): void {
    this.selectedEdgeId = '';
  }

  get displayEdges(): DisplayInstanceEdge[] {
    const connectedEdges = this.focusedNodeId
      ? this.edges.filter((edge) => edge.source === this.focusedNodeId || edge.target === this.focusedNodeId)
      : [];

    return this.edges
      .map((edge) => ({
        ...edge,
        sourceNode: this.nodeById(edge.source),
        targetNode: this.nodeById(edge.target),
        labelOffsetIndex: this.edgeLabelOffsetIndex(edge, connectedEdges)
      }))
      .filter((edge): edge is DisplayInstanceEdge => Boolean(edge.sourceNode && edge.targetNode));
  }

  nodeById(id: string): NodeInstance | undefined {
    for (const group of this.groups) {
      const node = group.nodes.find((item) => item.id === id);
      if (node) {
        return node;
      }
    }
    return undefined;
  }

  edgePath(edge: DisplayInstanceEdge): string {
    const source = edge.sourceNode;
    const target = edge.targetNode;
    const middleX = (source.x + target.x) / 2;
    const middleY = (source.y + target.y) / 2;
    const bend = this.edgeBend(edge);
    return `M ${source.x} ${source.y} Q ${middleX} ${middleY + bend} ${target.x} ${target.y}`;
  }

  edgeLabelX(edge: DisplayInstanceEdge): number {
    const labelPosition = this.edgeLabelPosition(edge);
    return labelPosition.x;
  }

  edgeLabelY(edge: DisplayInstanceEdge): number {
    const labelPosition = this.edgeLabelPosition(edge);
    return labelPosition.y;
  }

  isConnectedEdge(edge: InstanceEdge): boolean {
    return Boolean(this.focusedNodeId && (edge.source === this.focusedNodeId || edge.target === this.focusedNodeId));
  }

  isSelectedEdge(edge: InstanceEdge): boolean {
    return this.selectedEdgeId === edge.id;
  }

  isEdgeDimmed(edge: InstanceEdge): boolean {
    return Boolean(this.focusedNodeId && !this.isConnectedEdge(edge) && !this.isSelectedEdge(edge) && edge.status !== 'error');
  }

  shouldShowEdgeLabel(edge: InstanceEdge): boolean {
    return this.isConnectedEdge(edge) || this.isSelectedEdge(edge);
  }

  private edgeLabelOffsetIndex(edge: InstanceEdge, connectedEdges: InstanceEdge[]): number {
    const edgeIndex = connectedEdges.findIndex((item) => item.id === edge.id);
    if (edgeIndex < 0) {
      return 0;
    }

    const middle = (connectedEdges.length - 1) / 2;
    return edgeIndex - middle;
  }

  private edgeLabelPosition(edge: DisplayInstanceEdge): { x: number; y: number } {
    const source = edge.sourceNode;
    const target = edge.targetNode;
    const labelT = edge.target === this.focusedNodeId ? 0.68 : 0.42;
    const baseX = source.x + (target.x - source.x) * labelT;
    const baseY = source.y + (target.y - source.y) * labelT;
    const dx = target.x - source.x;
    const dy = target.y - source.y;
    const length = Math.hypot(dx, dy) || 1;
    const normalX = -dy / length;
    const normalY = dx / length;
    const offset = this.clamp(edge.labelOffsetIndex, -3, 3) * 8;

    return {
      x: baseX + normalX * offset,
      y: baseY + normalY * offset
    };
  }

  weightText(weight: number): string {
    return weight.toFixed(2);
  }

  private normalizeLayerStatus(layer: BusinessLayer): BusinessLayer {
    return {
      ...layer,
      status: layer.weight > this.moduleWeightLimit ? 'error' : 'normal',
      children: layer.children?.map((child) => this.normalizeLayerStatus(child))
    };
  }

  private layerForSelectedInstance(layer: BusinessLayer): BusinessLayer {
    if (!this.selectedGroup || !this.selectedInstance) {
      return layer;
    }

    if (this.selectedGroup.id === 'group-a' && layer.id === 'a-forward') {
      return this.forwardLayerForSelectedANode(layer, this.selectedInstance.id);
    }

    return this.applyNodeLayerWeights(layer, this.selectedInstance.id);
  }

  private forwardLayerForSelectedANode(layer: BusinessLayer, nodeId: string): BusinessLayer {
    const forwardingEdges = this.edges.filter((edge) => edge.source === nodeId && (edge.label === 'A-B' || edge.label === 'A-C'));
    const maxWeight = forwardingEdges.length
      ? Math.max(...forwardingEdges.map((edge) => edge.weight))
      : this.layerWeightForNode(nodeId, layer.id, layer.name, layer.weight);

    return {
      ...layer,
      weight: this.layerWeightForNode(nodeId, layer.id, layer.name, maxWeight),
      children: forwardingEdges.map((edge) => ({
        id: `forward-${edge.id}`,
        name: `${edge.source} -> ${edge.target}`,
        weight: edge.weight,
        status: edge.weight > this.moduleWeightLimit ? 'error' : 'normal',
        layout: 'full' as LayerLayout,
        note: edge.label === 'A-B' ? '集群内转发' : '主备链路转发'
      }))
    };
  }

  private applyNodeLayerWeights(layer: BusinessLayer, nodeId: string): BusinessLayer {
    return {
      ...layer,
      weight: this.layerWeightForNode(nodeId, layer.id, layer.name, layer.weight),
      children: layer.children?.map((child) => this.applyNodeLayerWeights(child, nodeId))
    };
  }

  private layerWeightForNode(nodeId: string, layerId: string, layerName: string, fallbackWeight: number): number {
    return this.nodeLayerWeights[nodeId]?.[layerId] ?? this.nodeLayerWeights[nodeId]?.[layerName] ?? fallbackWeight;
  }

  trackGroup(_: number, group: TopologyGroup): string {
    return group.id;
  }

  trackNode(_: number, node: NodeInstance): string {
    return node.id;
  }

  trackEdge(_: number, edge: InstanceEdge): string {
    return edge.id;
  }

  trackLayer(_: number, layer: BusinessLayer): string {
    return layer.id;
  }

  private nodeBounds(): { minX: number; maxX: number; minY: number; maxY: number } {
    return { minX: 20, maxX: 1580, minY: 20, maxY: 740 };
  }

  private clamp(value: number, min: number, max: number): number {
    return Math.min(max, Math.max(min, value));
  }

  private svgPointFromPointer(event: PointerEvent): DOMPoint | null {
    const svg = (event.currentTarget as SVGElement).ownerSVGElement ?? (event.currentTarget as SVGSVGElement);
    const matrix = svg.getScreenCTM();
    if (!matrix) {
      return null;
    }

    const point = svg.createSVGPoint();
    point.x = event.clientX;
    point.y = event.clientY;
    return point.matrixTransform(matrix.inverse());
  }

  private async loadTopologyData(): Promise<void> {
    try {
      const topologyResponse = await fetch('/data/topology.json');

      if (!topologyResponse.ok) {
        throw new Error(`Failed to load topology data: ${topologyResponse.status}`);
      }

      const topologyData = await topologyResponse.json() as MockTopologyData;
      this.nodeLayerWeights = await this.loadNodeLayerWeights();
      this.groups = this.createGroups(topologyData.nodes);
      this.edges = this.createInstanceEdges(topologyData.edges);
    } catch (error) {
      console.error(error);
    }
  }

  private async loadNodeLayerWeights(): Promise<NodeLayerWeightMap> {
    try {
      const response = await fetch('/data/node-layer-weights.json');
      if (!response.ok) {
        return {};
      }

      return await response.json() as NodeLayerWeightMap;
    } catch {
      return {};
    }
  }

  private groupIdForNodeId(nodeId: string): GroupId {
    const prefix = this.nodePrefix(nodeId);

    if (prefix === 'A') {
      return 'group-a';
    }

    if (prefix === 'B') {
      return 'group-b';
    }

    return 'group-c';
  }

  private nodePrefix(nodeId: string): 'A' | 'B' | 'C' {
    return nodeId.slice(0, 1) as 'A' | 'B' | 'C';
  }

  private createGroups(nodes: MockTopologyNode[]): TopologyGroup[] {
    const aNodes = nodes.filter((node) => node.id.startsWith('A-'));
    const bNodes = nodes.filter((node) => node.id.startsWith('B-'));
    const cNodes = nodes.filter((node) => node.id.startsWith('C-'));

    return [
      {
        id: 'group-a',
        title: 'A节点集群',
        subtitle: '对外服务入口',
        type: '集群',
        count: aNodes.length,
        x: 560,
        y: 85,
        width: 480,
        height: 250,
        status: this.groupStatus(aNodes),
        nodes: this.createNodeGrid('A', aNodes, 560, 85, 480, 250, 5),
        layers: this.createALayers()
      },
      {
        id: 'group-b',
        title: 'B节点集群',
        subtitle: '业务处理集群',
        type: '集群',
        count: bNodes.length,
        x: 540,
        y: 435,
        width: 520,
        height: 260,
        status: this.groupStatus(bNodes),
        nodes: this.createNodeGrid('B', bNodes, 540, 435, 520, 260, 6),
        layers: this.createBLayers()
      },
      {
        id: 'group-c',
        title: 'C主备节点',
        subtitle: '主备高可用',
        type: '主备',
        count: cNodes.length,
        x: 180,
        y: 305,
        width: 1240,
        height: 90,
        status: this.groupStatus(cNodes),
        nodes: this.createNodeGrid('C', cNodes, 180, 305, 1240, 90, 2),
        layers: this.createCLayers()
      }
    ];
  }

  private groupStatus(nodes: MockTopologyNode[]): NodeStatus {
    return nodes.some((node) => node.maxModuleWeight > this.moduleWeightLimit) ? 'error' : 'normal';
  }

  private createInstanceEdges(edges: MockTopologyEdge[]): InstanceEdge[] {
    return edges.map((edge, index) => {
      const sourceGroup = this.groupIdForNodeId(edge.source);
      const targetGroup = this.groupIdForNodeId(edge.target);
      const label = `${this.nodePrefix(edge.source)}-${this.nodePrefix(edge.target)}`;

      return {
        id: `${label}-${edge.source}-${edge.target}-${index}`,
        source: edge.source,
        target: edge.target,
        sourceGroup,
        targetGroup,
        weight: edge.weight,
        label,
        status: edge.weight > this.moduleWeightLimit ? 'error' : 'normal'
      };
    });
  }

  private edgeBend(edge: InstanceEdge): number {
    if (edge.label === 'A-B') {
      return 22;
    }

    if (edge.label === 'A-C') {
      return 54;
    }

    return -42;
  }

  private createNodeGrid(
    prefix: 'A' | 'B' | 'C',
    nodes: MockTopologyNode[],
    groupX: number,
    groupY: number,
    groupWidth: number,
    groupHeight: number,
    columns: number
  ): NodeInstance[] {
    if (prefix === 'C') {
      return this.createStandbyNodePair(nodes, groupX, groupY, groupWidth, groupHeight);
    }

    const paddingX = 28;
    const paddingTop = 72;
    const availableWidth = groupWidth - paddingX * 2;
    const count = nodes.length;
    const rows = Math.ceil(count / columns);
    const availableHeight = groupHeight - paddingTop - 34;
    const gapX = columns === 1 ? 0 : availableWidth / (columns - 1);
    const gapY = rows === 1 ? 0 : availableHeight / (rows - 1);

    return nodes.map((node, index) => {
      const column = index % columns;
      const row = Math.floor(index / columns);
      const isError = node.maxModuleWeight > this.moduleWeightLimit;
      return {
        id: node.id,
        name: node.name,
        status: isError ? 'error' : 'normal',
        load: node.load,
        maxModuleWeight: node.maxModuleWeight,
        x: groupX + paddingX + column * gapX,
        y: groupY + paddingTop + row * gapY
      };
    });
  }

  private createStandbyNodePair(
    nodes: MockTopologyNode[],
    groupX: number,
    groupY: number,
    groupWidth: number,
    groupHeight: number
  ): NodeInstance[] {
    const y = groupY + groupHeight / 2;
    const positions = [
      groupX + groupWidth * 0.06,
      groupX + groupWidth * 0.94
    ];

    return nodes.map((node, index) => ({
      id: node.id,
      name: node.name,
      status: node.maxModuleWeight > this.moduleWeightLimit ? 'error' : 'normal',
      load: node.load,
      maxModuleWeight: node.maxModuleWeight,
      x: positions[index] ?? groupX + groupWidth / 2,
      y
    }));
  }

  private createALayers(): BusinessLayer[] {
    return [
      {
        id: 'a-external-network',
        name: '外部网络层',
        weight: 0.92,
        status: 'normal',
        layout: 'full',
        note: '承接外部请求，作为整个集群统一入口'
      },
      {
        id: 'a-software',
        name: '内部软件处理层',
        weight: 0.84,
        status: 'normal',
        layout: 'nested',
        note: '完成协议解析与软件内部处理'
      },
      {
        id: 'a-forward',
        name: '内部网络转发层',
        weight: 0.71,
        status: 'normal',
        layout: 'split',
        note: '根据业务流转发到B节点或C节点',
        children: [
          { id: 'a-to-b', name: 'A -> B', weight: 0.76, status: 'normal', layout: 'full', note: '集群内转发' },
          { id: 'a-to-c', name: 'A -> C', weight: 0.63, status: 'normal', layout: 'full', note: '主备链路转发' }
        ]
      }
    ];
  }

  private createBLayers(): BusinessLayer[] {
    return [
      { id: 'b-flow', name: '流控层', weight: 0.82, status: 'normal', layout: 'full', note: '控制进入B节点的请求速率' },
      {
        id: 'b-software',
        name: '内部软件处理层',
        weight: 0.88,
        status: 'normal',
        layout: 'nested',
        note: '异常兜底与软件内部处理'
      },
      {
        id: 'b-io',
        name: '异步调度层',
        weight: 0.66,
        status: 'normal',
        layout: 'split',
        note: '处理同步和异步IO',
        children: [
          { id: 'b-sync-io', name: '同步IO', weight: 0.61, status: 'normal', layout: 'full', note: '同步访问' },
          { id: 'b-async-io', name: '异步IO', weight: 0.72, status: 'normal', layout: 'full', note: '事件投递' }
        ]
      },
      { id: 'b-store', name: '块层', weight: 0.58, status: 'normal', layout: 'full', note: '落盘、缓存同步' }
    ];
  }

  private createCLayers(): BusinessLayer[] {
    return [
      { id: 'c-flow', name: '流控层', weight: 0.74, status: 'normal', layout: 'full', note: '主备切换时保持入口流量稳定' },
      {
        id: 'c-software',
        name: '内部软件处理层',
        weight: 0.81,
        status: 'normal',
        layout: 'nested',
        note: '承接主备状态判断和业务处理',
        children: [
          { id: 'c-active', name: '主节点逻辑', weight: 0.83, status: 'normal', layout: 'full', note: '主链路' },
          { id: 'c-standby', name: '备节点逻辑', weight: 0.69, status: 'normal', layout: 'full', note: '备链路' }
        ]
      },
      { id: 'c-transaction', name: '事务层', weight: 0.93, status: 'error', layout: 'full', note: '当前权重过高，需要重点关注' },
      {
        id: 'c-io',
        name: 'IO处理层',
        weight: 0.77,
        status: 'normal',
        layout: 'split',
        note: '处理主备读写请求',
        children: [
          { id: 'c-read', name: '读IO', weight: 0.71, status: 'normal', layout: 'full', note: '读请求' },
          { id: 'c-write', name: '写IO', weight: 0.84, status: 'normal', layout: 'full', note: '写请求' }
        ]
      },
      { id: 'c-store', name: '持久化层', weight: 0.89, status: 'normal', layout: 'full', note: '主备数据一致性与持久化' }
    ];
  }
}
