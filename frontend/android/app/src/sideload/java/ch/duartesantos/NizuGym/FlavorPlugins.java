package ch.duartesantos.NizuGym;


/** The APK from GitHub and NizuGym.ch installs its own updates (InstallPlugin). */
final class FlavorPlugins {
    private FlavorPlugins() {}

    static void register(MainActivity activity) {
        activity.registerFlavorPlugin(InstallPlugin.class);
    }
}
