// Unified layout dispatcher for all 10 diagram types -> normalized SceneGraph.

import { DIAGRAM_TYPES, validateSpec } from '../schemas.js';
import { layoutElkGraph } from './elk-graph.js';
import { SPECIALIZED_LAYOUTS, layoutSpecialized } from './specialized.js';

export { layoutElkGraph, measureTextWidth, rectsOverlap, segmentIntersectsRect } from './elk-graph.js';
export {
  SPECIALIZED_LAYOUTS,
  layoutErd,
  layoutSequence,
  layoutSpecialized,
  layoutTimeline,
  layoutTree,
  layoutWaterfall,
} from './specialized.js';

/**
 * Lays out a validated diagram spec (or validates an unnormalized diagram spec automatically)
 * and returns a normalized SceneGraph:
 * { kind, title, subtitle, meta, width, height, groups, nodes, edges, lanes, blocks, legend, cards }
 */
export function layoutDiagram(validatedSpec) {
  if (!validatedSpec || typeof validatedSpec !== 'object') {
    throw new Error('layoutDiagram requires a valid diagram spec object');
  }
  if (!DIAGRAM_TYPES.includes(validatedSpec.type)) {
    throw new Error(`layoutDiagram does not support type "${String(validatedSpec.type)}"`);
  }

  // Ensure normalized defaults even if caller passed a raw spec directly
  const spec = validatedSpec.meta && Array.isArray(validatedSpec.nodes) && Array.isArray(validatedSpec.edges)
    ? validatedSpec
    : (() => {
        const res = validateSpec(validatedSpec);
        if (!res.ok) {
          throw new Error(`Invalid diagram spec: ${res.errors.map((e) => e.message).join('; ')}`);
        }
        return res.data;
      })();

  if (Object.prototype.hasOwnProperty.call(SPECIALIZED_LAYOUTS, spec.type)) {
    return layoutSpecialized(spec);
  }
  return layoutElkGraph(spec);
}
