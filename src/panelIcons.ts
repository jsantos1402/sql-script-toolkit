import * as vscode from "vscode";

// Icons of the tabs opened by the extension panels (files in the "images" folder of the extension).
let base: vscode.Uri | undefined;

export function initPanelIcons(extensionUri: vscode.Uri) {
    base = extensionUri;
}

export function panelIcon(name: "activity" | "jobs" | "jobeditor" | "explorer"): { light: vscode.Uri; dark: vscode.Uri } | undefined {
    if (!base) { return undefined; }
    return {
        light: vscode.Uri.joinPath(base, "images", `${name}-light.svg`),
        dark: vscode.Uri.joinPath(base, "images", `${name}-dark.svg`),
    };
}

// Closes VS Code's bottom panel (Terminal, Output, Query Results docked at bottom) when opening our full-size panels.
export function closeBottomPanel(): void {
    void Promise.resolve(vscode.commands.executeCommand("workbench.action.closePanel")).catch(() => { /* ignore */ });
}
