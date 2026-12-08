import { l10n } from '../../core/l10n';

export type AutoPaintCondition = 'slopeAbove' | 'heightBelow' | 'heightAbove';

export interface AutoPaintRule {
  condition: AutoPaintCondition;
  value: number;
  textureClass: number;
}

export const AUTO_PAINT_CONDITIONS: readonly { condition: AutoPaintCondition; label: string; unit: string }[] = [
  { condition: 'slopeAbove', label: l10n.t('Slope above'), unit: '°' },
  { condition: 'heightBelow', label: l10n.t('Height below'), unit: '' },
  { condition: 'heightAbove', label: l10n.t('Height above'), unit: '' },
];

export const MAX_AUTO_PAINT_RULES = 12;

const CELL_SIZE = 10;

export interface CellGround {
  slope: number;
  height: number;
}

export const readCellGround = (samples: ArrayLike<number>, width: number, height: number, scale: number, x: number, y: number): CellGround => {
  const sample = (column: number, row: number) => samples[Math.min(row, height - 1) * width + Math.min(column, width - 1)] * scale;
  const h00 = sample(x, y);
  const h10 = sample(x + 1, y);
  const h01 = sample(x, y + 1);
  const h11 = sample(x + 1, y + 1);
  const dx = (h10 + h11 - h00 - h01) / 2 / CELL_SIZE;
  const dy = (h01 + h11 - h00 - h10) / 2 / CELL_SIZE;

  return { slope: (Math.atan(Math.hypot(dx, dy)) * 180) / Math.PI, height: (h00 + h10 + h01 + h11) / 4 };
};

export const isRuleMatched = (rule: AutoPaintRule, ground: CellGround): boolean =>
  rule.condition === 'slopeAbove' ? ground.slope > rule.value : rule.condition === 'heightBelow' ? ground.height < rule.value : ground.height > rule.value;

export const findAutoPaintRule = (rules: readonly AutoPaintRule[], ground: CellGround): number => rules.findIndex((rule) => isRuleMatched(rule, ground));
