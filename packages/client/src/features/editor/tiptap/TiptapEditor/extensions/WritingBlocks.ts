import { Extension, Mark, Node } from '@tiptap/react';

import { ListItem } from '@tiptap/extension-list-item';

export const ChecklistItem = ListItem.extend({
    addKeyboardShortcuts() {
        return {
            ...this.parent?.(),
            Enter: () =>
                this.editor.commands.splitListItem(
                    this.name,
                    this.editor.getAttributes(this.name)['data-checked'] == null ? {} : { 'data-checked': 'false' }
                )
        };
    },
    addNodeView() {
        return ({ node, editor, getPos }) => {
            const dom = document.createElement('li');
            const contentDOM = document.createElement('div');
            const input = document.createElement('input');
            input.type = 'checkbox';
            input.contentEditable = 'false';
            input.addEventListener('change', () => {
                const pos = getPos();
                if (editor.isEditable && typeof pos === 'number') {
                    editor.view.dispatch(editor.state.tr.setNodeAttribute(pos, 'data-checked', String(input.checked)));
                }
            });
            const update = (next: typeof node) => {
                if (next.type !== node.type) return false;
                const state = next.attrs['data-checked'];
                if (next.attrs.id) dom.id = next.attrs.id;
                else dom.removeAttribute('id');
                if (state === 'true' || state === 'false') {
                    dom.dataset.taskEditor = '';
                    input.checked = state === 'true';
                    input.disabled = !editor.isEditable;
                    input.setAttribute('aria-label', next.textContent || '☑');
                    if (!input.parentNode) dom.prepend(input);
                } else {
                    delete dom.dataset.taskEditor;
                    input.remove();
                }
                return true;
            };
            dom.append(contentDOM);
            update(node);
            return { dom, contentDOM, update, stopEvent: (event) => event.target === input };
        };
    }
});

export const WritingAttributes = Extension.create({
    name: 'writingAttributes',
    addGlobalAttributes() {
        return [
            {
                types: ['listItem'],
                attributes: {
                    'data-checked': {
                        default: null,
                        keepOnSplit: false,
                        parseHTML: (element) => element.getAttribute('data-checked')
                    }
                }
            },
            { types: ['listItem', 'superscript'], attributes: { id: { default: null, keepOnSplit: false } } }
        ];
    }
});

export const WritingBlocks = [
    Mark.create({
        name: 'keyboardKey',
        parseHTML: () => [{ tag: 'kbd:not(:has(kbd))' }],
        renderHTML: () => ['kbd', 0]
    }),
    Node.create({
        name: 'disclosure',
        group: 'block',
        content: 'disclosureTitle block+',
        defining: true,
        parseHTML: () => [{ tag: 'details' }],
        renderHTML: () => ['details', 0],
        addNodeView() {
            return () => {
                const dom = document.createElement('details');
                dom.open = true;
                return { dom, contentDOM: dom };
            };
        }
    }),
    Node.create({
        name: 'disclosureTitle',
        content: 'inline*',
        defining: true,
        parseHTML: () => [{ tag: 'summary' }],
        renderHTML: () => ['summary', 0]
    }),
    Node.create({
        name: 'definitionList',
        group: 'block',
        content: '(definitionTerm | definitionBody)+',
        parseHTML: () => [{ tag: 'dl' }],
        renderHTML: () => ['dl', 0]
    }),
    Node.create({
        name: 'definitionTerm',
        content: 'inline*',
        parseHTML: () => [{ tag: 'dt' }],
        renderHTML: () => ['dt', 0]
    }),
    Node.create({
        name: 'definitionBody',
        content: 'block+',
        parseHTML: () => [{ tag: 'dd' }],
        renderHTML: () => ['dd', 0]
    })
];
