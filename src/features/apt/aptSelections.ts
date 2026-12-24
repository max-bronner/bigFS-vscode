import type { SymbolPlace } from '../../webview/apt/protocol';

type Select = (character: number, place?: SymbolPlace) => Promise<void>;

export class AptSelections {
  private readonly waiting = new Map<string, Parameters<Select>>();
  private readonly drawn = new Map<string, Select>();

  public async request(movie: string, ...selection: Parameters<Select>): Promise<void> {
    const select = this.drawn.get(movie);

    if (select) {
      await select(...selection);
    } else {
      this.waiting.set(movie, selection);
    }
  }

  public async markDrawn(movie: string, select: Select): Promise<void> {
    this.drawn.set(movie, select);

    const selection = this.waiting.get(movie);

    if (selection) {
      this.waiting.delete(movie);
      await select(...selection);
    }
  }

  public forget(movie: string): void {
    this.drawn.delete(movie);
    this.waiting.delete(movie);
  }
}
