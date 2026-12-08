import { Uri, workspace } from 'vscode';
import { resolveRelativePath } from '../../core/paths';

export const resolveIncludeUri = (
  documentUri: Uri,
  includePath: string,
): Uri => {
  return documentUri.with({ path: `/${resolveRelativePath(documentUri.path, includePath)}` });
};

export const includeExists = async (uri: Uri): Promise<boolean> => {
  try {
    await workspace.fs.stat(uri);

    return true;
  } catch {
    return false;
  }
};
