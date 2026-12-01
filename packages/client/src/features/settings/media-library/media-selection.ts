interface SelectableMedia {
    path: string;
    size: number;
    isUsed: boolean;
    isRecent: boolean;
}

const sizeUnits = ['B', 'KB', 'MB', 'GB'] as const;

export const isDeletableMedia = (item: SelectableMedia) => !item.isUsed && !item.isRecent;

export const selectedDeletion = (items: readonly SelectableMedia[], selected: ReadonlySet<string>) => {
    const targets = items.filter((item) => isDeletableMedia(item) && selected.has(item.path));
    return {
        paths: targets.map((item) => item.path),
        size: targets.reduce((total, item) => total + item.size, 0)
    };
};

export const formatFileSize = (bytes: number, locale: string) => {
    let value = Math.max(0, bytes);
    let unit = 0;
    while (value >= 1024 && unit < sizeUnits.length - 1) {
        value /= 1024;
        unit += 1;
    }
    const number = new Intl.NumberFormat(locale, { maximumFractionDigits: unit === 0 ? 0 : 1 }).format(value);
    return `${number} ${sizeUnits[unit]}`;
};
