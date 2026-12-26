// makeIcon — lucide-compatible icon component factory.
// iconNode data is plain [tag, attrs][] pairs extracted from the docs bundle.
import { forwardRef, createElement } from "react";

const defaultAttrs = {
  xmlns: "http://www.w3.org/2000/svg",
  width: 24,
  height: 24,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2,
  strokeLinecap: "round",
  strokeLinejoin: "round",
};

const kebab = (s) =>
  s.replace(/^([A-Z])|[\s-_]+(\w)/g, (m, p1, p2) =>
    p2 ? `-${p2.toLowerCase()}` : p1.toLowerCase()
  );

export function makeIcon([name, iconNode]) {
  const Comp = forwardRef(function LucideIcon(
    {
      color = "currentColor",
      size = 24,
      strokeWidth = 2,
      absoluteStrokeWidth,
      className = "",
      children,
      ...rest
    },
    ref
  ) {
    return createElement(
      "svg",
      {
        ref,
        ...defaultAttrs,
        width: size,
        height: size,
        stroke: color,
        strokeWidth: absoluteStrokeWidth
          ? (Number(strokeWidth) * 24) / Number(size)
          : strokeWidth,
        className: `lucide lucide-${kebab(name)} ${className}`.trim(),
        ...rest,
      },
      [
        ...iconNode.map(([tag, attrs], i) =>
          createElement(tag, { ...attrs, key: attrs.key ?? i })
        ),
        ...(Array.isArray(children) ? children : [children]).filter(Boolean),
      ]
    );
  });
  Comp.displayName = name;
  return Comp;
}
