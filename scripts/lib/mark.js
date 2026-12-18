// The Social's mark: three peers joined to each other and to nothing else — no
// hub, because there is no server in the middle of this network (DESIGN.md §1).
// Used by the app icons (scripts/make-icons.js) and the link preview card
// (scripts/make-social-image.js), so the two cannot drift apart.

import { disc, stroke, union } from './raster.js';

/**
 * The mark as one shape, in whatever units `centre` and `radius` are given in
 * (pixels for the card, fractions of the canvas for the icons).
 *
 * `radius` is the circumradius of the triangle of node *centres*, not of the
 * mark: the nodes and the round caps of the links reach beyond it. The node and
 * link sizes are fractions of it, so the mark is one shape at every size.
 *
 * It points up, then sits a quarter of a radius low, because the shape is
 * taller above the centroid of the triangle than below it: the shift is what
 * puts its bounding box, rather than the triangle, in the middle of the space.
 */
export function mark(centre, radius) {
  const node = radius * 0.42;
  const link = radius * 0.26; // the stroke's full width
  const origin = [centre[0], centre[1] + radius * 0.25];
  const vertices = [-90, 30, 150].map((degrees) => {
    const angle = (degrees * Math.PI) / 180;
    return [origin[0] + radius * Math.cos(angle), origin[1] + radius * Math.sin(angle)];
  });

  const shapes = vertices.map((vertex) => disc(vertex, node));
  for (let i = 0; i < vertices.length; i++) {
    shapes.push(stroke(vertices[i], vertices[(i + 1) % vertices.length], link));
  }
  return union(shapes);
}
