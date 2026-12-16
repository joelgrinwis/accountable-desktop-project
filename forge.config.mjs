// Electron Forge: what goes into the installers. Only the compiled app and the built frontend are packaged.
export default {
  packagerConfig: {
    name: "Accountable",
    executableName: "accountable",
    asar: false,
    // The packaged app needs just these folders and its dependencies. The sources and tests stay out.
    ignore: (file) => {
      if (file === "") return false;
      const keep = ["/package.json", "/desktop/dist", "/frontend/dist", "/node_modules"];
      return !keep.some((k) => file === k || file.startsWith(k + "/") || k.startsWith(file + "/"));
    },
  },
  makers: [
    {
      name: "@electron-forge/maker-deb",
      config: {
        options: {
          name: "accountable",
          productName: "Accountable",
          description: "Sales, money and books for a small business, on your own computer.",
          maintainer: "Accountable",
          homepage: "https://github.com/ed-donner/accountable",
          categories: ["Office", "Finance"],
        },
      },
    },
    { name: "@electron-forge/maker-zip", platforms: ["darwin", "linux", "win32"], config: {} },
    {
      name: "@electron-forge/maker-squirrel",
      platforms: ["win32"],
      config: {
        name: "Accountable",
        authors: "Accountable",
        description: "Sales, money and books for a small business, on your own computer.",
      },
    },
    { name: "@electron-forge/maker-dmg", platforms: ["darwin"], config: { name: "Accountable" } },
  ],
};
