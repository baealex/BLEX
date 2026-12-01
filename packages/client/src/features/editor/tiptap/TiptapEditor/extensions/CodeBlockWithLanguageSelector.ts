import { ReactNodeViewRenderer } from '@tiptap/react';
import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight';
import { Fragment } from '@tiptap/pm/model';
import { CodeBlockNodeView } from '../components/nodeviews/CodeBlockNodeView';

export const CodeBlockWithLanguageSelector = CodeBlockLowlight.extend({
    name: 'codeBlock',

    parseHTML() {
        return [
            {
                tag: 'pre',
                preserveWhitespace: 'full' as const,
                getContent: (node, schema) => {
                    const text = (node.textContent ?? '').replace(/\n$/, '');
                    return text ? Fragment.from(schema.text(text)) : Fragment.empty;
                }
            }
        ];
    },

    addNodeView() {
        return ReactNodeViewRenderer(CodeBlockNodeView);
    }
});
