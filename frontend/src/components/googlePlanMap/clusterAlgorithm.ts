import { SuperClusterAlgorithm, type AlgorithmInput, type AlgorithmOutput } from "@googlemaps/markerclusterer";

export const CLUSTER_ONLY_ZOOM_THRESHOLD = 10;

export class ClusterOnlyWhenZoomedOutAlgorithm extends SuperClusterAlgorithm {
  private readonly clusterOnlyZoomThreshold: number;

  constructor(clusterOnlyZoomThreshold: number) {
    super({});
    this.clusterOnlyZoomThreshold = clusterOnlyZoomThreshold;
  }

  calculate(input: AlgorithmInput): AlgorithmOutput {
    const output = super.calculate(input);
    const zoom = input.map.getZoom() ?? 0;
    if (zoom > this.clusterOnlyZoomThreshold) {
      return output;
    }
    return {
      ...output,
      clusters: output.clusters.filter((cluster) => cluster.markers.length > 1)
    };
  }
}

