#!/usr/bin/env python3
"""Minimal StatusNotifierWatcher so a tray icon has somewhere to register.

Electron uses libayatana-appindicator on Linux, which speaks the
StatusNotifierItem protocol over the session bus. A container has no panel, so
this script owns org.kde.StatusNotifierWatcher and prints what registers.
"""

import sys

import dbus
import dbus.mainloop.glib
import dbus.service
from gi.repository import GLib

BUS_NAME = 'org.kde.StatusNotifierWatcher'
BUS_PATH = '/StatusNotifierWatcher'


def show(text):
    print(text, flush=True)


class Watcher(dbus.service.Object):
    def __init__(self, bus):
        super().__init__(bus, BUS_PATH)
        self.items = []

    @dbus.service.method(BUS_NAME, in_signature='s', out_signature='')
    def RegisterStatusNotifierItem(self, service):
        show(f'REGISTER item={service}')
        self.items.append(str(service))
        self.PropertiesChanged(BUS_NAME, {'RegisteredStatusNotifierItems': self.items}, [])

    @dbus.service.method(BUS_NAME, in_signature='s', out_signature='')
    def RegisterStatusNotifierHost(self, service):
        show(f'REGISTER host={service}')

    @dbus.service.signal('org.freedesktop.DBus.Properties', signature='sa{sv}as')
    def PropertiesChanged(self, interface, changed, invalidated):
        pass

    @dbus.service.method('org.freedesktop.DBus.Properties', in_signature='ss', out_signature='v')
    def Get(self, interface, prop):
        return self.GetAll(interface).get(prop, '')

    @dbus.service.method('org.freedesktop.DBus.Properties', in_signature='s', out_signature='a{sv}')
    def GetAll(self, interface):
        return {
            'RegisteredStatusNotifierItems': dbus.Array(self.items, signature='s'),
            'IsStatusNotifierHostRegistered': dbus.Boolean(True),
            'ProtocolVersion': dbus.Int32(0),
        }


def main():
    dbus.mainloop.glib.DBusGMainLoop(set_as_default=True)
    bus = dbus.SessionBus()
    name = dbus.service.BusName(BUS_NAME, bus)
    watcher = Watcher(bus)
    show(f'WATCHER ready on {bus.get_unique_name()}')

    def report():
        for item in watcher.items:
            for prop in ('Id', 'Title', 'IconName', 'Status'):
                try:
                    service, _, item_path = item.partition('/')
                    path = '/' + item_path if item_path else '/StatusNotifierItem'
                    value = bus.get_object(service, path).Get(
                        'org.kde.StatusNotifierItem', prop, dbus_interface='org.freedesktop.DBus.Properties'
                    )
                    show(f'ITEM {service} {path} {prop}={value}')
                except Exception as error:  # noqa: BLE001 - missing props are fine
                    show(f'ITEM {service} {prop} unavailable: {error}')
        return False

    GLib.timeout_add(4000, report)
    GLib.MainLoop().run()


if __name__ == '__main__':
    try:
        main()
    except Exception as error:  # noqa: BLE001
        show(f'WATCHER-FAILED {error}')
        sys.exit(1)
