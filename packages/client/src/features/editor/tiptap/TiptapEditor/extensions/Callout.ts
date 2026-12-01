import { Node } from '@tiptap/react';

const variants = ['info', 'warning', 'danger'] as const;
type Variant = (typeof variants)[number];

export interface CalloutLabels {
    variants: Record<Variant, string>;
    trigger: (variant: Variant) => string;
}

export const Callout = Node.create<{ labels: CalloutLabels }>({
    name: 'callout',
    group: 'block',
    content: 'block+',
    defining: true,
    addOptions() {
        return {
            labels: {
                variants: { info: 'Info', warning: 'Warning', danger: 'Danger' },
                trigger: (variant) => variant
            }
        };
    },
    addAttributes() {
        return {
            variant: {
                default: 'info',
                parseHTML: (element) => {
                    const kind = element.getAttribute('data-callout');
                    return kind === 'warning' || kind === 'danger' ? kind : 'info';
                },
                renderHTML: ({ variant }) => (variant === 'info' ? {} : { 'data-callout': variant })
            }
        };
    },
    parseHTML: () => [{ tag: 'aside.post-callout' }],
    renderHTML: ({ HTMLAttributes }) => ['aside', { ...HTMLAttributes, class: 'post-callout' }, 0],
    addNodeView() {
        const { labels } = this.options;
        return ({ node, editor, getPos }) => {
            const dom = document.createElement('aside');
            dom.className = 'post-callout';
            const contentDOM = document.createElement('div');
            contentDOM.className = 'callout-content';

            const trigger = document.createElement('div');
            trigger.className = 'callout-type-trigger';
            trigger.contentEditable = 'false';
            const select = document.createElement('select');
            for (const variant of variants) select.add(new Option(labels.variants[variant], variant));
            trigger.append(select);
            dom.append(trigger, contentDOM);

            select.addEventListener('change', () => {
                const position = getPos();
                if (editor.isEditable && typeof position === 'number') {
                    editor.view.dispatch(editor.state.tr.setNodeAttribute(position, 'variant', select.value));
                }
            });

            const update = (next: typeof node) => {
                if (next.type !== node.type) return false;
                const variant = next.attrs.variant as Variant;
                dom.dataset.callout = variant;
                trigger.hidden = !editor.isEditable;
                select.value = variant;
                const label = labels.trigger(variant);
                select.setAttribute('aria-label', label);
                select.title = label;
                return true;
            };
            update(node);

            return {
                dom,
                contentDOM,
                update,
                stopEvent: (event) => event.target === select,
                ignoreMutation: (mutation) => trigger.contains(mutation.target)
            };
        };
    }
});
