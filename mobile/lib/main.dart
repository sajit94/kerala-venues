import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

void main() => runApp(const ProviderScope(child: VenuesApp()));

const teal = Color(0xFF0F766E);
const saffron = Color(0xFFF59E0B);

final router = GoRouter(routes: [
  GoRoute(path: '/', builder: (_, __) => const OnboardingScreen()),
  GoRoute(path: '/map', builder: (_, __) => const MapHomeScreen()),
  GoRoute(path: '/venue/:id', builder: (_, s) => VenueDetailScreen(id: s.pathParameters['id']!)),
  GoRoute(path: '/chat/:id', builder: (_, s) => ChatScreen(venueId: s.pathParameters['id']!)),
  GoRoute(path: '/profile', builder: (_, __) => const ProfileScreen()),
]);

class VenuesApp extends StatelessWidget {
  const VenuesApp({super.key});
  @override
  Widget build(BuildContext context) => MaterialApp.router(
        title: 'Kerala Venues',
        routerConfig: router,
        theme: ThemeData(colorSchemeSeed: teal, useMaterial3: true),
        darkTheme: ThemeData(colorSchemeSeed: teal, brightness: Brightness.dark, useMaterial3: true),
        supportedLocales: const [Locale('en'), Locale('ml'), Locale('hi'), Locale('ta'), Locale('kn')],
      );
}

class ResponsibleBanner extends StatelessWidget {
  const ResponsibleBanner({super.key});
  @override
  Widget build(BuildContext context) => Container(
        color: saffron.withOpacity(.15),
        padding: const EdgeInsets.all(8),
        child: const Text('Legal drinking age applies. Please drink responsibly. Never drink and drive. '
            'Venue details are informational and may be out of date.',
            style: TextStyle(fontSize: 12)),
      );
}

class OnboardingScreen extends StatefulWidget {
  const OnboardingScreen({super.key});
  @override
  State<OnboardingScreen> createState() => _OnboardingState();
}
class _OnboardingState extends State<OnboardingScreen> {
  bool age = false, consent = false;
  @override
  Widget build(BuildContext context) => Scaffold(
        body: SafeArea(
          child: Padding(
            padding: const EdgeInsets.all(24),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              const Text('Welcome to Kerala', style: TextStyle(fontSize: 28, fontWeight: FontWeight.bold)),
              const SizedBox(height: 16),
              CheckboxListTile(value: age, onChanged: (v) => setState(() => age = v!),
                  title: const Text('I am of legal drinking age in Kerala')),
              CheckboxListTile(value: consent, onChanged: (v) => setState(() => consent = v!),
                  title: const Text('I agree to the privacy policy (DPDP Act 2023)')),
              const Spacer(),
              SizedBox(
                width: double.infinity, height: 52,
                child: FilledButton(
                  onPressed: age && consent ? () => context.go('/map') : null,
                  child: const Text('Continue'),
                ),
              ),
            ]),
          ),
        ),
      );
}

class MapHomeScreen extends StatelessWidget {
  const MapHomeScreen({super.key});
  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Nearby venues'), actions: [
          IconButton(icon: const Icon(Icons.person), tooltip: 'Profile', onPressed: () => context.push('/profile')),
        ]),
        body: Column(children: const [
          ResponsibleBanner(),
          Expanded(child: Center(child: Text('MapLibre map + filters here (TODO)'))),
        ]),
      );
}

class VenueDetailScreen extends StatelessWidget {
  final String id;
  const VenueDetailScreen({super.key, required this.id});
  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text('Venue $id')),
        body: Center(child: FilledButton.icon(
            icon: const Icon(Icons.chat), label: const Text('Join chat'),
            onPressed: () => context.push('/chat/$id'))),
      );
}

class ChatScreen extends StatelessWidget {
  final String venueId;
  const ChatScreen({super.key, required this.venueId});
  @override
  Widget build(BuildContext context) => DefaultTabController(
        length: 2,
        child: Scaffold(
          appBar: AppBar(title: const Text('Chat'),
              bottom: const TabBar(tabs: [Tab(text: 'Live now'), Tab(text: 'Past visitors')])),
          body: const TabBarView(children: [
            Center(child: Text('WebSocket messages (TODO)')),
            Center(child: Text('History (TODO)')),
          ]),
        ),
      );
}

class ProfileScreen extends StatelessWidget {
  const ProfileScreen({super.key});
  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Profile')),
        body: ListView(children: const [
          ListTile(leading: Icon(Icons.bookmark), title: Text('Saved venues')),
          ListTile(leading: Icon(Icons.language), title: Text('Language')),
          ListTile(leading: Icon(Icons.delete_forever), title: Text('Delete account and data')),
        ]),
      );
}
