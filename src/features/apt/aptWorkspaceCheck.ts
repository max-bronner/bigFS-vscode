import * as vscode from 'vscode';
import { formatCount } from '../../core/messages';
import { checkMovie } from '../../formats/apt/aptIntegrity';
import type { MovieAccess, Problem } from '../../formats/apt/aptIntegrity';
import type { ArchiveModel } from '../../services/archives/archiveModel';
import { describeError } from '../../core/errors';
import { createMovieAccess, findWorkspaceMovies } from './aptAccess';
import type { AptDocument } from './aptDocument';
import type { AptGameServices } from './aptMovieImports';

export const showProblems = (
  problems: vscode.DiagnosticCollection,
  uri: vscode.Uri,
  found: Problem[],
): void => {
  problems.set(
    uri,
    found.map((problem) => {
      const diagnostic = new vscode.Diagnostic(
        new vscode.Range(0, 0, 0, 0),
        problem.message,
        problem.severity === 'error'
          ? vscode.DiagnosticSeverity.Error
          : problem.severity === 'warning'
            ? vscode.DiagnosticSeverity.Warning
            : vscode.DiagnosticSeverity.Information,
      );

      diagnostic.source = 'APT';
      return diagnostic;
    }),
  );
};

export const readTextFinder = async (
  { index, gameLanguage }: Pick<AptGameServices, 'index' | 'gameLanguage'>,
  from: vscode.Uri,
): Promise<MovieAccess['findText']> => {
  await Promise.all([index.whenReady(), gameLanguage.ensure()]);

  return index.stringCount ? (label) => index.findString(label, from)?.text : undefined;
};

export const checkAptDocument = async (
  problems: vscode.DiagnosticCollection,
  document: AptDocument,
  unresolved: string[],
  findText?: MovieAccess['findText'],
): Promise<Problem[]> => {
  const found = [
    ...(await checkMovie({
      ...createMovieAccess(
        document.uri,
        document.name,
        document.image.bytes,
        document.editedFiles,
      ),
      findText,
    })),
    ...unresolved.map(
      (entry): Problem => ({
        severity: 'warning',
        message: vscode.l10n.t('The import {0} resolves in no install', entry),
      }),
    ),
  ];

  showProblems(problems, document.uri, found);
  return found;
};

export const checkAptWorkspace = async (
  archiveModel: ArchiveModel,
  problems: vscode.DiagnosticCollection,
  findDocument: (key: string) => AptDocument | undefined,
  game: Pick<AptGameServices, 'index' | 'gameLanguage'>,
): Promise<void> => {
  await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: vscode.l10n.t('Checking APT movies'),
      cancellable: true,
    },
    async (progress, token) => {
      const movies = await findWorkspaceMovies(archiveModel);

      let errors = 0;
      let warnings = 0;

      for (const [index, uri] of movies.entries()) {
        if (token.isCancellationRequested) {
          break;
        }
        progress.report({
          message: vscode.l10n.t('{0} of {1}', index + 1, movies.length),
          increment: 100 / movies.length,
        });

        const name = uri.path
          .slice(uri.path.lastIndexOf('/') + 1)
          .replace(/\.apt$/i, '');
        const open = findDocument(uri.toString());
        let found: Problem[];

        try {
          found = await checkMovie({
            ...(open
              ? createMovieAccess(uri, open.name, open.image.bytes, open.editedFiles)
              : createMovieAccess(uri, name, await vscode.workspace.fs.readFile(uri))),
            findText: await readTextFinder(game, uri),
          });
        } catch (error) {
          found = [
            {
              severity: 'error',
              message: vscode.l10n.t('Cannot read the movie: {0}', describeError(error)),
            },
          ];
        }
        errors += found.filter((each) => each.severity === 'error').length;
        warnings += found.filter(
          (each) => each.severity === 'warning',
        ).length;
        showProblems(problems, uri, found);
      }

      void vscode.window.showInformationMessage(
        vscode.l10n.t(
          'Checked {0}: {1}, {2}.',
          formatCount(movies.length, vscode.l10n.t('APT movie'), vscode.l10n.t('APT movies')),
          formatCount(errors, vscode.l10n.t('error'), vscode.l10n.t('errors')),
          formatCount(warnings, vscode.l10n.t('warning'), vscode.l10n.t('warnings')),
        ),
      );
      if (errors || warnings) {
        await vscode.commands.executeCommand(
          'workbench.actions.view.problems',
        );
      }
    },
  );
};
