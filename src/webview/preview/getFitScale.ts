export interface Size {
  width: number;
  height: number;
}

export const MIN_FIT_SCALE = 1 / 32;

export const MAX_FIT_SCALE = 16;

export const getFitScale = (room: Size, texture: Size): number => {
  const fitting = Math.min(room.width / texture.width, room.height / texture.height);

  return fitting >= 1 ? Math.min(MAX_FIT_SCALE, Math.floor(fitting)) : Math.max(MIN_FIT_SCALE, fitting);
};
