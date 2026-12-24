export const pickWeighted = <T extends { weight: number }>(rows: readonly T[], roll: number): T | undefined => {
  const total = rows.reduce((sum, row) => sum + Math.max(row.weight, 0), 0);
  let left = roll * total;

  for (const row of rows) {
    left -= Math.max(row.weight, 0);
    if (left < 0) {
      return row;
    }
  }
  return rows.at(-1);
};
