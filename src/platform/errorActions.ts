import { Disposable, window } from 'vscode';

export interface ErrorAction {
  title: string;
  run: () => unknown;
}

export type ErrorActionOffer = (
  error: unknown,
  retry?: () => Thenable<unknown>,
) => ErrorAction | undefined;

const offers = new Set<ErrorActionOffer>();

export const offerErrorAction = (offer: ErrorActionOffer): Disposable => {
  offers.add(offer);

  return new Disposable(() => offers.delete(offer));
};

export const findErrorAction = (
  error: unknown,
  retry?: () => Thenable<unknown>,
): ErrorAction | undefined =>
  [...offers].map((offer) => offer(error, retry)).find((found) => found !== undefined);

export const showErrorWithActions = async (
  message: string,
  error: unknown,
  retry?: () => Thenable<unknown>,
): Promise<void> => {
  const action = findErrorAction(error, retry);

  if (!action) {
    void window.showErrorMessage(message);
    return;
  }

  if ((await window.showErrorMessage(message, action.title)) === action.title) {
    await action.run();
  }
};
