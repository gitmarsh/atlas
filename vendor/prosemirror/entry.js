/* What Atlas uses of ProseMirror (https://prosemirror.net). It becomes window.PM. */
export { Schema, DOMParser, DOMSerializer, Fragment, Slice } from 'prosemirror-model';
export { EditorState, Plugin, TextSelection, NodeSelection, Selection } from 'prosemirror-state';
export { EditorView } from 'prosemirror-view';
export { keymap } from 'prosemirror-keymap';
export { history, undo, redo } from 'prosemirror-history';
export { baseKeymap, toggleMark, setBlockType, wrapIn, lift, chainCommands, exitCode } from 'prosemirror-commands';
export { inputRules, InputRule, undoInputRule } from 'prosemirror-inputrules';
export { wrapInList, splitListItem, liftListItem, sinkListItem } from 'prosemirror-schema-list';
export { tableNodes, tableEditing, addRowAfter, addColumnAfter, deleteRow, deleteColumn, deleteTable, goToNextCell, isInTable } from 'prosemirror-tables';
export { dropCursor } from 'prosemirror-dropcursor';
export { gapCursor } from 'prosemirror-gapcursor';
