import { l10n } from '../../core/l10n';

export const SELECT_HINT = l10n.t('Click to select · drag a box to select many · Shift adds · Ctrl toggles');
export const SELECTED_HINT = l10n.t('Drag to move, an arrow or X / Y / Z while dragging keep to an axis · drag the ring to turn · [ ] turn 15° · Delete removes · Insert duplicates · . frames');
export const WAYPOINT_HINT = l10n.t('Click to place a waypoint · drag from one waypoint to another to link · Shift+click places a linked chain · Esc stops');
export const AREA_DRAW_HINT = l10n.t('Click to add points · click the first point or press Enter to finish · Backspace removes the last · Esc cancels');
export const AREA_EDIT_HINT = l10n.t('Drag a point to move it · click an edge\'s midpoint to add one · Delete removes the point clicked last');
export const TERRAIN_HINT = l10n.t('Drag to paint · [ ] size · Shift+[ ] strength · Shift inverts · I picks · K overlay · Esc cancels the stroke');
export const RAMP_HINT = l10n.t('Drag from the foot of the ramp to its top · [ ] width · K overlay · Esc cancels');
export const TEXTURE_HINT = l10n.t('Drag to paint the texture with a hard edge · [ ] size · I picks the texture under the pointer · Esc cancels the stroke');
export const BRUSH_TEXTURE_HINT = l10n.t('Drag to paint the map brush\'s textures at this size and edge · [ ] size · I picks a texture under the pointer instead · Esc cancels the stroke');
export const CLIFF_FACE_HINT = l10n.t('Drag to lay cliff faces on the steep cells without one · Shift takes them away · [ ] size · K overlay · Esc cancels the stroke');
export const SOFTEN_EDGES_HINT = l10n.t('Drag to soften the hard texture edges under the brush, each cell keeping its texture · [ ] size · Esc cancels the stroke');
export const NO_CLIFF_FACE_HINT = l10n.t('Drag to take cliff faces away, leaving the cells their own texture stretched · Shift lays them · [ ] size · K overlay · Esc cancels the stroke');
export const CAPTURE_HINT = l10n.t('Drag a rectangle over the area to capture · Esc cancels');
export const SCATTER_HINT = l10n.t('Drag to paint the map brush · Shift+drag erases · [ ] size · Esc cancels the stroke');
export const SCRIPTS_HINT = l10n.t('Pick a script to see what it does and what it uses on the map · / searches · Alt+Left goes back');
export const PLAY_HINT = l10n.t('Try objects and effects on this map · nothing here is written to the map or saved');
export const READ_ONLY_HINT = l10n.t('Read-only map: part of a game install.');
