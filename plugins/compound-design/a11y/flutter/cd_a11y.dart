// cd-a11y-template: flutter v2
// compound-design native accessibility tier for Flutter (eye-check reads what this writes).
//
// Seeded by cd-init into <app>/test/cd_a11y/cd_a11y.dart. Do not edit the copy: edit the plugin's
// a11y/flutter/cd_a11y.dart and reseed (eye-check refuses a copy whose first line differs from the plugin's).
//
// The project writes one test file that lists its atlas cells and calls [cdA11yMain]. Per cell and device it runs
// six modalities and writes one JSON results file that `eye-check.mjs det` merges into checks.json:
//
//   labels     every visible actionable node has a label and a role; images and fields are named; no duplicates
//   targets    iOSTapTargetGuideline (44 pt, also at AX5), labeledTapTargetGuideline, androidTapTargetGuideline when asked
//   contrast   textContrastGuideline (WCAG AA: 4.5:1, 3:1 for large text)
//   textscale  no overflow and no render error at text scale 2.0 and 3.1 with Bold Text (iOS AX5 body: 53 / 17 pt)
//   keyboard   Tab reaches every visible action, in reading order; Shift-Tab steps back; focus is visible;
//              Esc closes a sheet, a dialog or a layer the project marks dismissible
//   motion     with Reduce Motion on, nothing keeps animating after the screen settles
//
// A theme twin (same layout, other palette) runs contrast only and records the rest as n/a, covered by its twin.
// Output: CD_A11Y_OUT (environment or --dart-define), default build/cd_a11y/<shard or all>.json.
// Shard: CD_A11Y_SHARD keeps only the rows whose key starts with it (run one area per `flutter test`).
import 'dart:convert';
import 'dart:io';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

const cdA11yTemplate = 'flutter v2';
const cdA11yModalities = [
  'labels',
  'targets',
  'contrast',
  'textscale',
  'keyboard',
  'motion',
];

/// One atlas cell on one device.
class CdA11yCell {
  CdA11yCell({
    required this.row,
    required this.device,
    required this.size,
    required this.build,
    this.twinOf,
    this.dismissible = false,
  });

  /// The eye's atlas key, `<screen>--<state>` exactly as `.cd/profile.json` states names it.
  final String row;

  /// The device label (`phone`, `pad`): violations carry it.
  final String device;

  /// The logical window size (device pixel ratio 1).
  final Size size;

  /// Builds the cell's root widget, fresh for each pump.
  final Widget Function() build;

  /// The row key of the twin this row shares a layout with; when set, only contrast runs here.
  final String? twinOf;

  /// The cell shows a layer the user can close (a sheet, a peek, a slid-over sidebar): Esc must close it.
  final bool dismissible;
}

class _Result {
  final Map<String, Map<String, dynamic>> rows = {};

  void put(
    String row,
    String modality,
    String device,
    List<Map<String, dynamic>> violations, {
    String? na,
    Map<String, dynamic>? extra,
  }) {
    final m = rows.putIfAbsent(row, () => {});
    final cur =
        (m[modality] ??= <String, dynamic>{
              'status': 'pass',
              'devices': <String>[],
              'violations': <dynamic>[],
            })
            as Map<String, dynamic>;
    if (na != null) {
      if ((cur['devices'] as List).isEmpty) {
        cur['status'] = 'n/a';
        cur['reason'] = na;
      }
      return;
    }
    if (cur['status'] == 'n/a') {
      cur
        ..remove('reason')
        ..['status'] = 'pass';
    }
    (cur['devices'] as List).add(device);
    for (final v in violations) {
      (cur['violations'] as List).add({'device': device, ...v});
    }
    if (violations.isNotEmpty) cur['status'] = 'fail';
    if (extra != null) (cur['extra'] ??= <String, dynamic>{})[device] = extra;
  }
}

String _env(String k) {
  final v = Platform.environment[k];
  if (v != null && v.isNotEmpty) return v;
  return switch (k) {
    'CD_A11Y_OUT' => const String.fromEnvironment('CD_A11Y_OUT'),
    'CD_A11Y_SHARD' => const String.fromEnvironment('CD_A11Y_SHARD'),
    'CD_A11Y_ANDROID' => const String.fromEnvironment('CD_A11Y_ANDROID'),
    _ => '',
  };
}

String? _rev() {
  try {
    final r = Process.runSync('git', ['rev-parse', 'HEAD']);
    return r.exitCode == 0 ? (r.stdout as String).trim() : null;
  } catch (_) {
    return null;
  }
}

/// Registers one widget test per cell and writes the results file after the last one.
///
/// [before] runs once (fonts); [setUp] runs before every pump (mock channels, preferences); [settle] lets the cell reach its resting state
/// (default: 14 pumps of 500 ms, enough for the shimmer and sheet transitions most apps use).
void cdA11yMain(
  List<CdA11yCell> cells, {
  Future<void> Function()? before,
  Future<void> Function(WidgetTester tester)? setUp,
  Future<void> Function(WidgetTester tester)? settle,
}) {
  final shard = _env('CD_A11Y_SHARD');
  final android = _env('CD_A11Y_ANDROID') == '1';
  final kept = cells
      .where((c) => shard.isEmpty || c.row.startsWith(shard))
      .toList();
  final result = _Result();
  final settleFn =
      settle ??
      (WidgetTester t) async {
        for (var i = 0; i < 14; i++) {
          await t.pump(const Duration(milliseconds: 500));
        }
      };

  if (before != null) setUpAll(before);

  tearDownAll(() {
    final out = _env('CD_A11Y_OUT').isNotEmpty
        ? _env('CD_A11Y_OUT')
        : 'build/cd_a11y/${shard.isEmpty ? 'all' : shard.replaceAll(RegExp(r'[^A-Za-z0-9._-]+'), '-')}.json';
    File(out)
      ..parent.createSync(recursive: true)
      ..writeAsStringSync(
        const JsonEncoder.withIndent(' ').convert({
          'cd_a11y': 1,
          'template': cdA11yTemplate,
          'tool': 'flutter',
          'rev': _rev(),
          'shard': shard.isEmpty ? null : shard,
          'generated_at': DateTime.now().toUtc().toIso8601String(),
          'rows': result.rows,
        }),
      );
    // ignore: avoid_print
    print('cd_a11y: wrote $out (${result.rows.length} rows)');
  });

  for (final cell in kept) {
    testWidgets('cd_a11y ${cell.row} (${cell.device})', (tester) async {
      Future<void> pump({
        double scale = 1,
        bool reduced = false,
        bool bold = false,
      }) async {
        tester.view.physicalSize = cell.size;
        tester.view.devicePixelRatio = 1;
        tester.platformDispatcher.textScaleFactorTestValue = scale;
        tester.platformDispatcher.accessibilityFeaturesTestValue =
            FakeAccessibilityFeatures(
              disableAnimations: reduced,
              boldText: bold,
            );
        if (setUp != null) await setUp(tester);
        await tester.pumpWidget(const SizedBox.shrink());
        await tester.pumpWidget(cell.build());
        await settleFn(tester);
      }

      addTearDown(() {
        tester.view.reset();
        tester.platformDispatcher.clearAllTestValues();
      });
      final handle = tester.ensureSemantics();
      try {
        final baseErrors = await _collectErrors(() => pump());
        result.put(cell.row, 'contrast', cell.device, await _contrast(tester));
        if (cell.twinOf != null) {
          for (final m in cdA11yModalities.where((m) => m != 'contrast')) {
            result.put(
              cell.row,
              m,
              cell.device,
              const [],
              na: 'same layout as ${cell.twinOf}; checked there',
            );
          }
          return;
        }
        result.put(cell.row, 'labels', cell.device, await _labels(tester));
        final targets = await _targets(tester, android: android);
        // the walk pumps the cell again; a render error it meets is recorded
        // once (at the default scale under textscale), never thrown
        late (List<Map<String, dynamic>>, Map<String, dynamic>) kb;
        await _collectErrors(() async {
          kb = await _keyboard(tester, cell, () => pump());
        });
        result.put(cell.row, 'keyboard', cell.device, kb.$1, extra: kb.$2);

        final scaleViolations = <Map<String, dynamic>>[
          for (final e in baseErrors) {'scale': 1.0, ...e},
        ];
        // 2.0 (WCAG 1.4.4), then 3.1 with Bold Text (iOS AX5): no overflow,
        // and the tap targets still 44 pt at AX5
        for (final s in [2.0, 3.1]) {
          final errors = await _collectErrors(
            () => pump(scale: s, bold: s > 3),
          );
          for (final e in errors) {
            scaleViolations.add({'scale': s, ...e});
          }
          if (s > 3) {
            for (final v in _reasons(
              await iOSTapTargetGuideline.evaluate(tester),
              'ios-44pt-ax5',
              2,
            )) {
              targets.add({'scale': s, ...v});
            }
          }
        }
        result.put(cell.row, 'textscale', cell.device, scaleViolations);
        result.put(cell.row, 'targets', cell.device, targets);

        final motion = <Map<String, dynamic>>[];
        final motionErrors = await _collectErrors(() => pump(reduced: true));
        final ticking = tester.binding.transientCallbackCount;
        if (ticking > 0) {
          final progressOnly = find
              .byWidgetPredicate(
                (w) => w is ProgressIndicator && w.value == null,
              )
              .evaluate()
              .isNotEmpty;
          motion.add({
            'rule': progressOnly ? 'indeterminate-progress' : 'keeps-animating',
            'severity': progressOnly ? 1 : 2,
            'detail':
                '$ticking animation callback(s) still scheduled after the screen settled with Reduce Motion on',
          });
        }
        final known = {for (final e in baseErrors) e['detail']};
        motion.addAll(motionErrors.where((e) => !known.contains(e['detail'])));
        result.put(cell.row, 'motion', cell.device, motion);
      } finally {
        // stop whatever still ticks so the next cell starts clean
        await tester.pumpWidget(const SizedBox.shrink());
        handle.dispose();
      }
    });
  }
}

// ---------- semantics helpers ----------

Iterable<SemanticsNode> _nodes(WidgetTester tester) sync* {
  for (final view in tester.binding.renderViews) {
    final root = view.owner?.semanticsOwner?.rootSemanticsNode;
    if (root == null) continue;
    final stack = <SemanticsNode>[root];
    while (stack.isNotEmpty) {
      final n = stack.removeLast();
      yield n;
      final kids = <SemanticsNode>[];
      n.visitChildren((c) {
        kids.add(c);
        return true;
      });
      stack.addAll(kids.reversed);
    }
  }
}

Rect _globalRect(SemanticsNode node) {
  var r = node.rect;
  for (SemanticsNode? c = node; c != null; c = c.parent) {
    final t = c.transform;
    if (t != null) r = MatrixUtils.transformRect(t, r);
  }
  return r;
}

bool _onScreen(WidgetTester tester, Rect r) {
  final w = Offset.zero & tester.view.physicalSize;
  final i = r.intersect(w);
  return !r.isEmpty && i.width > 1 && i.height > 1;
}

// A modal barrier (the scrim behind a sheet) carries tap and dismiss: it is the sheet's way out, not a control.
bool _actionable(SemanticsData d) =>
    (d.hasAction(ui.SemanticsAction.tap) ||
        d.hasAction(ui.SemanticsAction.longPress)) &&
    !d.hasAction(ui.SemanticsAction.dismiss);

bool _hasRole(SemanticsData d) {
  final f = d.flagsCollection;
  return f.isButton ||
      f.isLink ||
      f.isTextField ||
      f.isSlider ||
      f.isKeyboardKey ||
      f.isInMutuallyExclusiveGroup ||
      f.isToggled != ui.Tristate.none ||
      f.isChecked != ui.CheckedState.none ||
      f.isExpanded != ui.Tristate.none ||
      d.role != ui.SemanticsRole.none;
}

String _name(SemanticsData d) => [
  d.label,
  d.value,
  d.tooltip,
  d.hint,
].where((s) => s.trim().isNotEmpty).join(' ').trim();

Map<String, dynamic> _box(Rect r) => {
  'box': [r.left.round(), r.top.round(), r.width.round(), r.height.round()],
};

/// One finding per visible node: the actionable nodes, the images and the text fields.
Future<List<Map<String, dynamic>>> _labels(WidgetTester tester) async {
  final out = <Map<String, dynamic>>[];
  final seen = <String, Rect>{};
  for (final n in _nodes(tester)) {
    if (n.isMergedIntoParent || n.isInvisible) continue;
    final d = n.getSemanticsData();
    if (d.flagsCollection.isHidden) continue;
    final r = _globalRect(n);
    if (!_onScreen(tester, r)) continue;
    final name = _name(d);
    if (_actionable(d) || d.flagsCollection.isTextField) {
      if (name.isEmpty) {
        out.add({
          'rule': 'unlabeled',
          'severity': 3,
          'detail': 'an actionable node has no label, value, tooltip or hint',
          ..._box(r),
        });
      } else if (!_hasRole(d)) {
        out.add({
          'rule': 'no-role',
          'severity': 2,
          'detail':
              '"$name" takes a tap but has no role (VoiceOver does not say button)',
          ..._box(r),
        });
      }
      if (name.isNotEmpty) {
        final prev = seen[name];
        if (prev != null && !prev.overlaps(r)) {
          out.add({
            'rule': 'duplicate-label',
            'severity': 2,
            'detail': 'two actions both read "$name"',
            ..._box(r),
          });
        }
        seen[name] = r;
      }
    } else if (d.flagsCollection.isImage && name.isEmpty) {
      out.add({
        'rule': 'unlabeled-image',
        'severity': 2,
        'detail': 'an image node has no label (exclude it, or name it)',
        ..._box(r),
      });
    }
  }
  return out;
}

List<Map<String, dynamic>> _reasons(Evaluation e, String rule, int severity) {
  if (e.passed) return const [];
  final text = e.reason ?? rule;
  // the guidelines join one reason per node; each starts with the node or element description
  final parts = text
      .split(RegExp(r'\n(?=SemanticsNode#|[A-Z][A-Za-z0-9_]*[(-])'))
      .where((s) => s.trim().isNotEmpty);
  return [
    for (final p in parts)
      {
        'rule': rule,
        'severity': severity,
        'detail': p.trim().split('\n').take(3).join(' '),
      },
  ];
}

Future<List<Map<String, dynamic>>> _targets(
  WidgetTester tester, {
  required bool android,
}) async => [
  ..._reasons(await iOSTapTargetGuideline.evaluate(tester), 'ios-44pt', 3),
  ..._reasons(
    await labeledTapTargetGuideline.evaluate(tester),
    'labeled-target',
    3,
  ),
  if (android)
    ..._reasons(
      await androidTapTargetGuideline.evaluate(tester),
      'android-48dp',
      2,
    ),
];

Future<List<Map<String, dynamic>>> _contrast(WidgetTester tester) async =>
    _reasons(await textContrastGuideline.evaluate(tester), 'wcag-aa-text', 3);

/// Runs [body] with every framework error captured; returns overflow and render errors as violations.
Future<List<Map<String, dynamic>>> _collectErrors(
  Future<void> Function() body,
) async {
  final errors = <Map<String, dynamic>>[];
  final old = FlutterError.onError;
  FlutterError.onError = (details) {
    final msg = details.exceptionAsString().split('\n').first;
    final overflow = msg.contains('overflowed');
    errors.add({
      'rule': overflow ? 'overflow' : 'render-error',
      'severity': overflow ? 3 : 4,
      'detail': msg,
    });
  };
  try {
    await body();
  } finally {
    FlutterError.onError = old;
  }
  // one per distinct message
  final seen = <String>{};
  return errors.where((e) => seen.add('${e['rule']}|${e['detail']}')).toList();
}

// ---------- keyboard ----------

Future<Uint8List?> _shot(WidgetTester tester) async {
  final view = tester.binding.renderViews.first;
  final layer = view.debugLayer as OffsetLayer?;
  if (layer == null) return null;
  return tester.binding.runAsync<Uint8List?>(() async {
    final image = await layer.toImage(
      view.paintBounds,
      pixelRatio: 1 / view.flutterView.devicePixelRatio,
    );
    final bytes = await image.toByteData();
    final w = image.width;
    image.dispose();
    if (bytes == null) return null;
    final b = bytes.buffer.asUint8List();
    // keep the width in the first 4 bytes so a crop can index it
    return Uint8List.fromList([w & 255, (w >> 8) & 255, 0, 0, ...b]);
  });
}

bool _sameIn(Uint8List a, Uint8List b, Rect r) {
  final w = a[0] | (a[1] << 8);
  final h = (a.length - 4) ~/ (4 * w);
  final x0 = r.left.floor().clamp(0, w), x1 = r.right.ceil().clamp(0, w);
  final y0 = r.top.floor().clamp(0, h), y1 = r.bottom.ceil().clamp(0, h);
  for (var y = y0; y < y1; y++) {
    for (var x = x0; x < x1; x++) {
      final i = 4 + (y * w + x) * 4;
      if (a[i] != b[i] || a[i + 1] != b[i + 1] || a[i + 2] != b[i + 2]) {
        return false;
      }
    }
  }
  return true;
}

Rect? _focusRect() {
  final f = FocusManager.instance.primaryFocus;
  // a scope holding focus with nothing focused in it is not a stop
  if (f == null || f is FocusScopeNode) return null;
  final ctx = f.context;
  final ro = ctx?.findRenderObject();
  if (ro is! RenderBox || !ro.hasSize || !ro.attached) return null;
  return ro.localToGlobal(Offset.zero) & ro.size;
}

String _focusLabel() {
  final f = FocusManager.instance.primaryFocus;
  return f?.debugLabel ?? f?.context?.widget.runtimeType.toString() ?? '?';
}

bool _covers(Rect focus, Rect target) {
  final i = focus.intersect(target);
  if (i.width <= 0 || i.height <= 0) return false;
  final a = i.width * i.height;
  return a >= 0.5 * target.width * target.height ||
      a >= 0.5 * focus.width * focus.height;
}

Object? _topRoute(NavigatorState nav) {
  Route<dynamic>? top;
  nav.popUntil((r) {
    top = r;
    return true;
  });
  return top;
}

Set<String> _labelSet(WidgetTester tester) => {
  for (final n in _nodes(tester))
    if (!n.isMergedIntoParent &&
        !n.isInvisible &&
        _onScreen(tester, _globalRect(n)))
      _name(n.getSemanticsData()),
}..remove('');

Future<(List<Map<String, dynamic>>, Map<String, dynamic>)> _keyboard(
  WidgetTester tester,
  CdA11yCell cell,
  Future<void> Function() reset,
) async {
  final out = <Map<String, dynamic>>[];
  // the visible actions, before focus moves anything
  final targets = <(String, Rect)>[];
  for (final n in _nodes(tester)) {
    if (n.isMergedIntoParent || n.isInvisible) continue;
    final d = n.getSemanticsData();
    if (d.flagsCollection.isHidden ||
        !(_actionable(d) || d.flagsCollection.isTextField)) {
      continue;
    }
    final r = _globalRect(n);
    if (_onScreen(tester, r)) targets.add((_name(d), r));
  }
  final before = await _shot(tester);
  FocusManager.instance.primaryFocus?.unfocus();
  await tester.pump();

  final stops = <(String, Rect)>[];
  for (var i = 0; i < 80; i++) {
    await tester.sendKeyEvent(LogicalKeyboardKey.tab);
    await tester.pump(const Duration(milliseconds: 50));
    final r = _focusRect();
    if (r == null) continue;
    if (stops.isNotEmpty && stops.first.$2 == r && stops.length > 1) {
      break; // wrapped
    }
    if (stops.isNotEmpty && stops.last.$2 == r) continue;
    stops.add((_focusLabel(), r));
  }
  // focus visible: the first three stops must change pixels inside their own box
  var invisible = 0;
  if (before != null && stops.isNotEmpty) {
    FocusManager.instance.primaryFocus?.unfocus();
    await tester.pump();
    for (final s in stops.take(3)) {
      await tester.sendKeyEvent(LogicalKeyboardKey.tab);
      // one frame to start the focus highlight, then let it fade in
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 300));
      final r = _focusRect();
      final after = await _shot(tester);
      if (r != null && after != null && _sameIn(before, after, r.inflate(4))) {
        invisible++;
        out.add({
          'rule': 'focus-invisible',
          'severity': 3,
          'detail': 'focus on ${s.$1} draws no visible change',
          ..._box(r),
        });
      }
    }
  }
  for (final t in targets) {
    if (!stops.any((s) => _covers(s.$2, t.$2))) {
      out.add({
        'rule': 'unreachable',
        'severity': 3,
        'detail':
            '"${t.$1.isEmpty ? '(unlabeled)' : t.$1}" is not reached by Tab',
        ..._box(t.$2),
      });
    }
  }
  // reading order: a stop that jumps up in the same column (or to its left) is out of order
  for (var i = 1; i < stops.length; i++) {
    final a = stops[i - 1].$2, b = stops[i].$2;
    if (b.top < a.top - 24 && b.left <= a.left + 24) {
      out.add({
        'rule': 'order',
        'severity': 2,
        'detail': 'Tab goes from ${stops[i - 1].$1} up to ${stops[i].$1}',
        ..._box(b),
      });
    }
  }
  // Shift-Tab from the second stop returns to the first
  if (stops.length >= 2) {
    FocusManager.instance.primaryFocus?.unfocus();
    await tester.pump();
    await tester.sendKeyEvent(LogicalKeyboardKey.tab);
    await tester.sendKeyEvent(LogicalKeyboardKey.tab);
    await tester.pump(const Duration(milliseconds: 50));
    final second = _focusRect();
    await tester.sendKeyDownEvent(LogicalKeyboardKey.shiftLeft);
    await tester.sendKeyEvent(LogicalKeyboardKey.tab);
    await tester.sendKeyUpEvent(LogicalKeyboardKey.shiftLeft);
    await tester.pump(const Duration(milliseconds: 50));
    final back = _focusRect();
    if (second != null && back == second) {
      out.add({
        'rule': 'shift-tab',
        'severity': 2,
        'detail': 'Shift-Tab does not move focus back',
      });
    }
  }
  // Esc closes a sheet, a dialog or a layer the project marked dismissible. The cell is pumped again first, so
  // focus is where the app puts it on open (an autofocus shell keeps its Esc handler live), as the user meets it.
  await reset();
  final navs = find
      .byType(Navigator)
      .evaluate()
      .map((e) => (e as StatefulElement).state as NavigatorState)
      .toList();
  // only a layer over the page (a sheet, a dialog, a popup): Esc closing a full pushed page is not expected
  final poppable = navs.where((n) {
    final top = n.canPop() ? _topRoute(n) : null;
    return top is ModalRoute && !top.opaque;
  }).toList();
  var esc = 'n/a';
  if (poppable.isNotEmpty || cell.dismissible) {
    final tops = {for (final n in poppable) n: _topRoute(n)};
    final labels = _labelSet(tester);
    await tester.sendKeyEvent(LogicalKeyboardKey.escape);
    for (var i = 0; i < 4; i++) {
      await tester.pump(const Duration(milliseconds: 250));
    }
    final closed =
        tops.entries.any(
          (e) => !e.key.mounted || _topRoute(e.key) != e.value,
        ) ||
        (cell.dismissible &&
            poppable.isEmpty &&
            !_sameSet(labels, _labelSet(tester)));
    esc = closed ? 'closed' : 'stayed';
    if (!closed) {
      out.add({
        'rule': 'esc',
        'severity': 3,
        'detail':
            'Esc does not close the ${poppable.isNotEmpty ? 'sheet or dialog' : 'dismissible layer'}',
      });
    }
  }
  return (
    out,
    {
      'stops': stops.length,
      'targets': targets.length,
      'esc': esc,
      'focus_invisible': invisible,
    },
  );
}

bool _sameSet(Set<String> a, Set<String> b) =>
    a.length == b.length && a.containsAll(b);
