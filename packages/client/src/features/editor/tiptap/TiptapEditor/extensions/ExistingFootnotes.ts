import { Node } from '@tiptap/react';

const FootnoteReference = Node.create({
    name: 'footnoteReference',
    group: 'inline',
    inline: true,
    atom: true,
    addAttributes() {
        return {
            id: { default: null },
            href: { default: null },
            number: { default: '' }
        };
    },
    parseHTML() {
        return [
            {
                tag: 'sup',
                priority: 100,
                getAttrs: (element) => {
                    const anchor = element.querySelector('a.footnote-ref[href^="#fn:"]');
                    return anchor
                        ? {
                              id: element.getAttribute('id'),
                              href: anchor.getAttribute('href'),
                              number: anchor.textContent
                          }
                        : false;
                }
            }
        ];
    },
    renderHTML({ node }) {
        const { id, href, number } = node.attrs;
        return ['sup', { id }, ['a', { class: 'footnote-ref', href }, String(number)]];
    },
    addNodeView() {
        return ({ node }) => {
            const dom = document.createElement('sup');
            dom.className = 'text-[var(--color-prose-link)]';
            dom.textContent = String(node.attrs.number);
            return { dom };
        };
    }
});

const FootnoteBackReference = Node.create({
    name: 'footnoteBackReference',
    group: 'inline',
    inline: true,
    atom: true,
    addAttributes() {
        return { href: { default: null }, title: { default: null } };
    },
    parseHTML() {
        return [{ tag: 'a.footnote-backref[href^="#fnref"]', priority: 100 }];
    },
    renderHTML({ HTMLAttributes }) {
        return ['a', { ...HTMLAttributes, class: 'footnote-backref' }, '↩'];
    },
    addNodeView() {
        return () => {
            const dom = document.createElement('span');
            dom.className = 'text-[var(--color-prose-link)]';
            dom.textContent = '↩';
            return { dom };
        };
    }
});

const Footnotes = Node.create({
    name: 'footnotes',
    group: 'block',
    content: 'horizontalRule orderedList',
    isolating: true,
    parseHTML: () => [{ tag: 'div.footnote' }],
    renderHTML: () => ['div', { class: 'footnote' }, 0]
});

export const existingFootnoteExtensions = [FootnoteReference, FootnoteBackReference, Footnotes];
