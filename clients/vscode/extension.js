// Guided tours of code changes: follows the writer's tour and shows each stop as a diff with its note on it.
'use strict';
const path = require('node:path');
const vscode = require('vscode');
const { follow, post } = require('./src/writer');
const { committed, onDisk, treeOf } = require('./src/git');
const { cleanPath, currentStop, lineSpan, matchingFolder, newestWins, plainMarkdown } = require('./src/logic');

const SCHEME = 'writer-tour';
const WHY_NOT = { binary: 'a binary file', large: 'a file too large to show', other: 'not a file' };

function activate(context) {
  const log = vscode.window.createOutputChannel('Writer Tour');
  const comments = vscode.comments.createCommentController('writerTour', 'Tour');
  const unsent = new Map();           // "tour id, stop" -> the owner's replies on their way or not sent
  let stream = null;
  let tour = null, lastSeen = null;   // the newest tour heard, and its JSON
  let roomFor = null;                 // the tour the side bar was closed for
  let shown = null;                   // the stop on screen: { at, folder, thread, mark, decoration, drawn, when }

  const base = () => vscode.workspace.getConfiguration('writerTour').get('url');
  const folderFor = (repo) => matchingFolder(repo, (vscode.workspace.workspaceFolders ?? [])
    .filter((folder) => folder.uri.scheme === 'file').map((folder) => folder.uri.fsPath));

  // Old and new sides. The address says what to read; an empty side and a stand-in say so instead.
  const sideUri = (file, what) => vscode.Uri.from({ scheme: SCHEME, path: '/' + file, query: JSON.stringify(what) });
  const provider = {
    async provideTextDocumentContent(uri) {
      const what = JSON.parse(uri.query);
      if (what.not) return `(${WHY_NOT[what.not] ?? 'not shown'})\n`;
      if (!what.tree) return '';
      if (!folderFor(what.repo)) throw new Error('that repository is not open in this window');
      return (await committed(what.repo, what.tree, uri.path.slice(1))).text ?? '';
    },
  };

  function clear() {
    shown?.thread?.dispose();
    shown?.decoration?.dispose();
    shown = null;
  }

  // ---- the comment thread

  const key = () => `${shown.at.id}\n${shown.at.n}`;

  function comment(name, text, extra) {
    const body = new vscode.MarkdownString(plainMarkdown(text));
    body.isTrusted = false;
    return { body, mode: vscode.CommentMode.Preview, author: { name }, ...extra };
  }

  function when(at) {
    const date = new Date(typeof at === 'number' && at < 1e12 ? at * 1000 : at);
    return at && !Number.isNaN(date.getTime()) ? { timestamp: date } : {};
  }

  // Keeps the comment objects that have not changed, so that nothing the owner is doing is drawn again.
  function draw() {
    if (!shown?.thread) return;
    const { at, thread, drawn } = shown;
    const kept = (id, make) => drawn.get(id) ?? drawn.set(id, make()).get(id);
    const label = `${at.n} of ${at.count} · ${at.stop.title ?? ''}${shown.gone ? ' (deleted)' : ''}`;
    if (thread.label !== label) thread.label = label;
    const list = [kept(`note\n${at.stop.note}`, () => comment('Tour', at.stop.note))];
    for (const message of at.stop.messages ?? []) {
      list.push(kept(`message\n${message.id}\n${message.text}`,
        () => comment(message.by === 'owner' ? 'You' : 'Assistant', message.text, when(message.at))));
    }
    for (const reply of unsent.get(key()) ?? []) list.push(reply.comment);
    if (list.length !== thread.comments.length || list.some((one, i) => one !== thread.comments[i])) thread.comments = list;
  }

  async function send(id, n, text) {
    const at = `${id}\n${n}`;
    const reply = { text, comment: comment('You', text, { label: 'Sending' }) };
    unsent.set(at, [...(unsent.get(at) ?? []), reply]);
    draw();
    try {
      await post(base(), '/api/tour/say', { n, text });
      unsent.set(at, unsent.get(at).filter((one) => one !== reply));
      draw();
    } catch (error) {
      log.appendLine(`reply not sent: ${error.message}`);
      reply.comment = comment('You', text, { label: `Not sent: ${error.message}`, contextValue: 'writerTour.unsent' });
      reply.comment.again = () => {
        unsent.set(at, unsent.get(at).filter((one) => one !== reply));
        return send(id, n, text);
      };
      draw();
      const again = 'Send again';
      vscode.window.showErrorMessage(`Tour: your reply was not sent: ${error.message}. It is kept on stop ${n}.`, again)
        .then((chosen) => { if (chosen === again && unsent.get(at).includes(reply)) reply.comment.again(); });
    }
  }

  // ---- the editor

  const editorsOf = (uri) => vscode.window.visibleTextEditors.filter((editor) => editor.document.uri.toString() === uri.toString());

  function light() {
    if (!shown?.mark) return;
    for (const editor of editorsOf(shown.mark.uri)) editor.setDecorations(shown.decoration, [shown.mark.range]);
  }

  function reveal() {
    if (!shown?.mark) return;
    const column = vscode.window.tabGroups.activeTabGroup.viewColumn;
    for (const editor of editorsOf(shown.mark.uri)) {
      if (editor.viewColumn === undefined || editor.viewColumn === column) {
        editor.revealRange(shown.mark.range, vscode.TextEditorRevealType.InCenter);
      }
    }
    light();
  }

  // What to put left and right for a stop, and which of the two the note is about.
  async function sides(at, folder) {
    const file = cleanPath(at.stop.file);
    const committedSide = async (revision, side) => {
      const tree = await treeOf(folder, revision);
      const { kind } = await committed(folder, tree, file);
      const what = kind === 'text' ? { side, repo: folder, tree } : kind === 'missing' ? { side } : { side, not: kind };
      return { kind, uri: sideUri(file, what) };
    };
    const before = await committedSide(at.base, 'before');
    let after;
    if (at.head !== null) {
      after = await committedSide(at.head, 'after');
    } else {
      const { kind } = await onDisk(folder, file);
      const what = kind === 'missing' ? { side: 'after' } : { side: 'after', not: kind };
      after = { kind, uri: kind === 'text' ? vscode.Uri.file(path.join(folder, file)) : sideUri(file, what) };
    }
    if (before.kind === 'missing' && after.kind === 'missing') throw new Error('there is no such file on either side');
    const [wanted, other] = at.side === 'before' ? [before, after] : [after, before];
    const marked = wanted.kind === 'missing' ? other : wanted;
    const not = [before.kind, after.kind].find((kind) => WHY_NOT[kind]);
    return { file, before, after, marked, why: not && WHY_NOT[not] };
  }

  async function open(at, folder, superseded) {
    const same = Boolean(shown?.thread) && shown.at.where === at.where;    // asked for again: keep the thread
    if (!same) clear();
    if (roomFor !== at.id) {      // once a tour: the file tree takes the width the code needs, and can be opened again
      roomFor = at.id;
      await vscode.commands.executeCommand('workbench.action.closeSidebar');
    }
    const { file, before, after, marked, why } = await sides(at, folder);
    if (superseded()) return undefined;
    const look = { preview: true, preserveFocus: true };
    const gone = after.kind === 'missing';
    if (gone) {
      // Alone: a narrow diff is drawn inline, which hides the old side and with it the note.
      await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(before.uri), look);
    } else {
      await vscode.commands.executeCommand('vscode.diff', before.uri, after.uri, path.posix.basename(file), look);
    }
    const document = await vscode.workspace.openTextDocument(marked.uri);
    if (superseded()) return undefined;

    const [first, last] = lineSpan(at.stop.lines, document.lineCount);
    const range = new vscode.Range(first, 0, last, document.lineAt(last).text.length);
    if (!same) {
      const thread = comments.createCommentThread(marked.uri, range, []);
      thread.collapsibleState = vscode.CommentThreadCollapsibleState.Expanded;
      thread.canReply = true;
      const decoration = vscode.window.createTextEditorDecorationType({
        isWholeLine: true,
        backgroundColor: new vscode.ThemeColor('editor.findMatchHighlightBackground'),
        borderColor: new vscode.ThemeColor('editorInfo.foreground'),
        borderStyle: 'solid',
        borderWidth: '0 0 0 3px',
        overviewRulerColor: new vscode.ThemeColor('editorInfo.foreground'),
        overviewRulerLane: vscode.OverviewRulerLane.Full,
      });
      shown = { at, folder, thread, decoration, mark: { uri: marked.uri, range }, drawn: new Map() };
    } else {
      shown.at = at;
      shown.thread.collapsibleState = vscode.CommentThreadCollapsibleState.Expanded;
    }
    shown.gone = gone;
    shown.when = Date.now();
    draw();
    reveal();
    // A diff scrolls to its first change once it has worked it out, which can be after this.
    const current = shown;
    for (const wait of [150, 500]) setTimeout(() => { if (shown === current) reveal(); }, wait);
    return why;
  }

  // Brings the window in line with the newest tour. `again`: somebody asked for the stop it is already on.
  const sync = newestWins(async (job, waiting) => {
    const at = currentStop(job.tour);
    const folder = at && folderFor(at.repo);
    await vscode.commands.executeCommand('setContext', 'writerTour.open', Boolean(folder));
    if (!folder) return clear();

    const same = shown?.at.where === at.where;
    if (same && !(job.again && Date.now() - shown.when > 1000)) {
      shown.at = at;
      return draw();
    }
    const superseded = () => {
      const next = waiting();
      return next !== undefined && currentStop(next.tour)?.where !== at.where;
    };
    let why;
    try {
      why = await open(at, folder, superseded);
    } catch (error) {
      if (superseded()) return;
      why = error.message;
      log.appendLine(`stop ${at.n}: ${why}`);
      clear();
      shown = { at, folder, when: Date.now() };         // so that a new message does not try it all again
      vscode.window.showWarningMessage(`Tour: stop ${at.n} could not be shown: ${why}`);
    }
    if (superseded()) return;
    const answer = { id: at.id, n: at.n, ok: !why, ...(why && { why: why.slice(0, 200) }) };
    // Not waited for: the next stop must not queue behind a slow writer.
    post(base(), '/api/tour/shown', answer).catch((error) => log.appendLine(`could not answer the writer: ${error.message}`));
  }, {
    merge: (old, job) => ({ tour: job.tour, again: job.again || old.again }),
    failed: (error) => log.appendLine(error.stack ?? String(error)),
  });

  function connect() {
    stream?.stop();
    lastSeen = null;
    stream = follow(base(), {
      onTour(next, first) {
        const text = JSON.stringify(next);
        const again = !first && text === lastSeen;
        tour = next, lastSeen = text;
        sync({ tour, again });
      },
      onLost: (why) => log.appendLine(`${new Date().toISOString()} stream lost: ${why}`),
    });
  }

  async function go(to) {
    try {
      await post(base(), '/api/tour/go', { to }, 10000);          // it answers after up to 6 s
    } catch (error) {
      vscode.window.showInformationMessage(`Tour: ${error.message}`);
    }
  }

  context.subscriptions.push(
    log,
    comments,
    vscode.workspace.registerTextDocumentContentProvider(SCHEME, provider),
    vscode.commands.registerCommand('writerTour.next', () => go('next')),
    vscode.commands.registerCommand('writerTour.previous', () => go('back')),
    vscode.commands.registerCommand('writerTour.show', () => {
      if (shown) shown.when = 0;
      return sync({ tour, again: true });
    }),
    vscode.commands.registerCommand('writerTour.reply', ({ thread, text }) => {
      if (thread === shown?.thread && text.trim()) return send(shown.at.id, shown.at.n, text);
      return undefined;
    }),
    vscode.commands.registerCommand('writerTour.retry', (one) => one?.again?.()),
    vscode.window.onDidChangeVisibleTextEditors(light),
    vscode.workspace.onDidChangeWorkspaceFolders(() => sync({ tour, again: false })),
    vscode.workspace.onDidChangeConfiguration((change) => {
      if (change.affectsConfiguration('writerTour.url')) connect();
    }),
    { dispose: () => { stream?.stop(); clear(); } },
  );
  connect();
}

module.exports = { activate, deactivate() {} };
