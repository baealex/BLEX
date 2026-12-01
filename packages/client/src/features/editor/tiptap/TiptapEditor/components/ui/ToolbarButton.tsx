interface ToolbarButtonProps {
    onClick: () => void;
    isActive?: boolean;
    expanded?: boolean;
    disabled?: boolean;
    title: string;
    children: React.ReactNode;
    className?: string;
}

const ToolbarButton = ({
    onClick,
    isActive = false,
    expanded,
    disabled = false,
    title,
    children,
    className = ''
}: ToolbarButtonProps) => (
    <button
        type="button"
        onClick={onClick}
        onMouseDown={(event) => event.preventDefault()}
        disabled={disabled}
        title={title}
        aria-label={title}
        aria-pressed={expanded === undefined ? isActive : undefined}
        aria-expanded={expanded}
        className={`
            p-[8px] rounded-[6px] transition-colors duration-200 min-w-[36px] h-[36px] flex items-center justify-center
            ${isActive || expanded ? 'bg-action text-content-inverted' : 'text-content-secondary hover:bg-floating-glass-hover hover:text-content'}
            ${disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}
            ${className}
        `}
    >
        {children}
    </button>
);

export default ToolbarButton;
