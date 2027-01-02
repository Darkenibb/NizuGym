package ch.duartesantos.NizuGym.wear

/**
 * The Wearable Data Layer between the phone app (app/: WatchBridgePlugin, WatchListenerService,
 * WearPaths.java) and this watch app. Keep both sides in step.
 *
 *   /NizuGym/snapshot      data item, phone → watch: "snapshot" (the JSON of lib/watch-sync.js
 *                          buildSnapshot, the Apple Watch's), "at" (ms; a resend always changes it)
 *   /NizuGym/event/<id>    data item, watch → phone: "event" (one event's JSON, the Apple Watch's
 *                          events), "seq" (its order). The phone stores it, then deletes the item:
 *                          until then the Data Layer keeps it, phone asleep or out of reach.
 *   /NizuGym/open          message, phone → watch: a workout started on the phone, show it here.
 */
object Paths {
    const val SNAPSHOT = "/NizuGym/snapshot"
    const val EVENT_PREFIX = "/NizuGym/event/"
    const val OPEN = "/NizuGym/open"
    const val KEY_SNAPSHOT = "snapshot"
    const val KEY_AT = "at"
    const val KEY_EVENT = "event"
    const val KEY_SEQ = "seq"
    const val CAPABILITY_PHONE = "NizuGym_phone"
}
