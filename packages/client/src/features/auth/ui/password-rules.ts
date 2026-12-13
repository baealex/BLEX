export const minimumPasswordLength = 8;

export interface PasswordRules {
    longEnough: boolean;
    notOnlyNumbers: boolean;
    unlikePersonalDetails: boolean;
}

function similarity(left: string, right: string): number {
    const available = new Map<string, number>();
    for (const character of right) available.set(character, (available.get(character) ?? 0) + 1);
    let matches = 0;
    for (const character of left) {
        const count = available.get(character) ?? 0;
        if (!count) continue;
        matches += 1;
        available.set(character, count - 1);
    }
    return (2 * matches) / ([...left].length + [...right].length);
}

function resembles(password: string, detail: string): boolean {
    const lower = detail.toLowerCase();
    const parts = lower.split(/[^\p{L}\p{N}_]+/u);
    return [...parts, lower].some((part) => part && similarity(password, part) >= 0.7);
}

export function checkPasswordRules(password: string, personalDetails: string[]): PasswordRules {
    const lower = password.toLowerCase();
    return {
        longEnough: [...password].length >= minimumPasswordLength,
        notOnlyNumbers: password !== '' && !/^\p{N}+$/u.test(password),
        unlikePersonalDetails: password !== '' && !personalDetails.some((detail) => resembles(lower, detail))
    };
}

export const usernamePattern = /^[a-z0-9]{4,15}$/;

export function isUsernameValidForSettings(value: string, currentUsername: string): boolean {
    return value === currentUsername || usernamePattern.test(value);
}
