import { decodeGeometry } from './avatarGeometry.js';

export const palette = {
  pearl: '#f4f0e8', mist: '#afc8d4', spruce: '#46756d', clay: '#aa5442',
  sand: '#c7ab88', indigo: '#405781', slate: '#313b4e', ink: '#1f232d',
};

export const initialLook = {
  hair: 'HairOriginal', top: 'TopTee', bottom: 'BottomLong', shoes: 'Sneakers',
  topColor: 'spruce', bottomColor: 'slate', shoesColor: 'pearl',
};

const choices = {
  hair: ['HairOriginal', 'HairCrew', 'HairSide'],
  top: ['TopTee', 'TopPolo', 'TopSweat', 'none'],
  bottom: ['BottomShort', 'BottomLong', 'Shorts'],
  shoes: ['Sneakers', 'Slides'],
};

export function parseAvatar(bytes) {
  const parts = decodeGeometry(bytes);
  const groups = new Set(parts.map(p => p.group));
  if (!parts.some(p => p.name === 'Body') ||
      !['Head', 'Shorts', 'HairOriginal', 'Slides'].every(name => groups.has(name))) {
    throw new Error('Incomplete avatar');
  }
  const layers = ['skin'];
  if (groups.has('Muscle')) layers.push('muscle');
  if (groups.has('BoneCT') || groups.has('BoneEstimate')) layers.push('bones');
  return { parts, groups, layers };
}

export function optionsFor(model) {
  return Object.fromEntries(Object.entries(choices).map(([slot, names]) => [
    slot, names.filter(name => name === 'none' || model.groups.has(name)),
  ]));
}

export function sanitizeLook(model, look) {
  const clean = { ...initialLook };
  for (const [slot, names] of Object.entries(optionsFor(model))) {
    clean[slot] = names.includes(look?.[slot]) ? look[slot] :
      names.includes(initialLook[slot]) ? initialLook[slot] : names[0];
    const key = slot + 'Color';
    if (key in clean && Object.hasOwn(palette, look?.[key])) clean[key] = look[key];
  }
  return clean;
}

export function selectParts(model, look, layer) {
  const { hair, top, bottom, shoes, topColor, bottomColor, shoesColor } = sanitizeLook(model, look);
  const tint = { [top]: palette[topColor], [bottom]: palette[bottomColor], [shoes]: palette[shoesColor] };
  const surface = new Set(['Head', 'Body', 'Eyes', 'Brows', 'Lashes', 'Stubble', hair, top, bottom, shoes]);
  if (top !== 'TopSweat') surface.add('Watch');
  return model.parts.filter(({ name, group }) => {
    if (layer !== 'skin') {
      return group === 'BoneCT' || group === 'BoneEstimate' ||
        (layer === 'muscle' && (group === 'Muscle' || name === 'Eyes__Globe'));
    }
    if (name === 'Body__UpperLegs') return bottom === 'Shorts';
    return surface.has(group);
  }).map(part => ({ ...part, tint: part.fixed ? null : tint[part.group] || null }));
}
