export const getVerticalScale = (sampleBytes: 1 | 2): number =>
  sampleBytes === 1 ? 0.625 : 0.0390625;
