declare module "d3-force-3d" {
  interface RadialForce<N> {
    (alpha: number): void;
    initialize(nodes: N[], ...args: unknown[]): void;
    strength(value: number | ((node: N) => number)): RadialForce<N>;
    radius(value: number | ((node: N) => number)): RadialForce<N>;
  }
  export function forceRadial<N = unknown>(radius: number | ((node: N) => number), x?: number, y?: number, z?: number): RadialForce<N>;
}
