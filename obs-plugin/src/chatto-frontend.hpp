// SPDX-License-Identifier: GPL-3.0-or-later
// What the plugin does with OBS's own UI (obs-frontend-api): following its outputs (#44, #49)
// and the "Chatto" hotkeys in Settings > Hotkeys (#46).
#pragma once

namespace chatto {

void frontend_load();
void frontend_unload();

} // namespace chatto
