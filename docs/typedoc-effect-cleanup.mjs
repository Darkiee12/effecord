import { Converter, ReflectionKind } from "typedoc";

const EFFECT_FACTORY_RE =
  /(?:Schema\.(?:TaggedError|TaggedClass|Class|ErrorClass)|Data\.TaggedError|Context\.Tag|ServiceMap\.Service|Effect\.Service|Error\.TaggedError)\b|\)\(/;

const isEffectFactoryRef = (ref) => {
  if (!ref) return false;
  const text = typeof ref.name === "string" ? ref.name : String(ref);
  return EFFECT_FACTORY_RE.test(text);
};

const isInternalBrandProp = (refl) => {
  if (refl.kind !== ReflectionKind.Property) return false;
  if (refl.name !== "brand" || !refl.flags?.isReadonly) return false;
  const typeStr = refl.type ? refl.type.toString() : "";
  return typeStr.includes("symbol") || typeStr.includes("brand");
};

export function load(app) {
  app.converter.on(Converter.EVENT_RESOLVE_END, (context) => {
    const toRemove = [];
    for (const refl of Object.values(context.project.reflections)) {
      if (isInternalBrandProp(refl)) {
        toRemove.push(refl);
        continue;
      }
      if (isEffectFactoryRef(refl.inheritedFrom)) {
        refl.inheritedFrom = undefined;
      }
      if (isEffectFactoryRef(refl.overwrites)) {
        refl.overwrites = undefined;
      }
      if (Array.isArray(refl.signatures)) {
        for (const sig of refl.signatures) {
          if (isEffectFactoryRef(sig.inheritedFrom)) {
            sig.inheritedFrom = undefined;
          }
          if (isEffectFactoryRef(sig.overwrites)) {
            sig.overwrites = undefined;
          }
        }
      }
      if (refl.getSignature) {
        if (isEffectFactoryRef(refl.getSignature.inheritedFrom)) {
          refl.getSignature.inheritedFrom = undefined;
        }
        if (isEffectFactoryRef(refl.getSignature.overwrites)) {
          refl.getSignature.overwrites = undefined;
        }
      }
      if (refl.setSignature) {
        if (isEffectFactoryRef(refl.setSignature.inheritedFrom)) {
          refl.setSignature.inheritedFrom = undefined;
        }
        if (isEffectFactoryRef(refl.setSignature.overwrites)) {
          refl.setSignature.overwrites = undefined;
        }
      }
    }
    for (const refl of toRemove) {
      context.project.removeReflection(refl);
    }
  });
}
