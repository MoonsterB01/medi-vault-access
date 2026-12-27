import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Mail, ArrowLeft } from "lucide-react";
import PublicLayout from "@/components/PublicLayout";
import SEO from "@/components/SEO";
import { SUPPORT_EMAIL, SUPPORT_MAILTO } from "@/lib/support-contact";
import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";

export default function ContactUs() {
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    const checkAuth = async () => {
      const { data: { session } } = await supabase.auth.getSession();
      setIsLoggedIn(!!session);
    };
    checkAuth();
  }, []);

  return (
    <PublicLayout>
      <SEO title="Contact MediVault - Get in Touch" description="Contact MediVault for product support and privacy requests." path="/contact-us" />
      <header className="container mx-auto px-4 py-16 text-center">
        {isLoggedIn && (
          <Button variant="outline" onClick={() => navigate('/patient-dashboard')} className="mb-6">
            <ArrowLeft className="h-4 w-4 mr-2" />
            Back to Dashboard
          </Button>
        )}
        <h1 className="text-4xl font-bold mb-4">Contact Us</h1>
        <p className="text-xl text-muted-foreground mb-8 max-w-3xl mx-auto">
          Get in touch for product support, privacy requests or security concerns.
        </p>
      </header>
      <section className="container mx-auto px-4 pb-16">
        <Card className="max-w-xl mx-auto">
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><Mail className="h-5 w-5" /> Email MediVault</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <a href={SUPPORT_MAILTO} className="text-primary hover:underline break-all font-medium">{SUPPORT_EMAIL}</a>
            <p className="text-sm text-muted-foreground">Describe your question or concern without including medical records, passwords or other sensitive health details.</p>
            <Button asChild className="w-full"><a href={SUPPORT_MAILTO}>Open email app</a></Button>
            <p className="text-sm text-muted-foreground">MediVault is not an emergency medical service. For urgent medical needs, contact a healthcare professional or local emergency services.</p>
          </CardContent>
        </Card>
      </section>
    </PublicLayout>
  );
}
