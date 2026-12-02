import { useState, useEffect } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { X, Plus } from 'lucide-react';
import { Client } from '@/hooks/useClients';
import { useActiveEmployees } from '@/hooks/useEmployees';
import { BodyMeasurementInput } from '@/hooks/useBodyMeasurements';

const skinTypes = ['Normal', 'Oily', 'Dry', 'Combination', 'Sensitive'];
const hairTypes = ['Normal', 'Oily', 'Dry', 'Frizzy', 'Thin', 'Thick', 'Curly', 'Straight'];
// Program names, not a generic goal category — each value is the literal
// program name the client is enrolled in.
const goals = [
  '12 WEEKS GROUP WEIGHT LOSS CHALLENGE',
  'Corporate Seminar',
  'Corporate wellness challenge',
  'Corporate Wellness Program',
  'Diet plan for lactating mother',
  'Disease Management with weight management program',
  'Fit in 90: The 3-Month Wellness Challenge',
  'Fitness certificate session',
  'GROUP WEIGHT LOSS',
  'Holistic program (Without Diet Plan)',
  'National nutrition month offer',
  'One week diet plan for Kids',
  'Pregnancy Diet Program',
  'Single - Clinical Diet Plan',
  'Specific disease management program',
  'Weaning diet plan',
  'Weight gain Program',
  'Weight gain program for kids',
  'Weight loss (international client)',
  'Weight loss program',
  'Weight loss program for kids',
  'Weight management and overall fitness program',
].map((name) => ({ value: name, label: name }));
const dietPreferences = [
  { value: 'vegetarian', label: 'Vegetarian' },
  { value: 'non-vegetarian', label: 'Non-Vegetarian' },
  { value: 'vegan', label: 'Vegan' },
  { value: 'eggetarian', label: 'Eggetarian' },
];

interface ClientFormData {
  name: string;
  phone: string;
  email: string;
  address: string;
  date_of_birth: string;
  anniversary_date: string;
  height: string;
  weight: string;
  gender: string;
  skin_type: string;
  hair_type: string;
  goal: string;
  diet_preference: string;
  health_conditions: string[];
  supplements: string;
  total_fees: string;
  total_receivables: string;
  notes: string;
  is_active: boolean;
  portal_access_enabled: boolean;
  service_start_date: string;
  service_duration_months: string;
  number_of_diet_charts: string;
  employee_id: string;
  pause_start_date: string;
  pause_duration_days: string;
  measurement_date: string;
  initial_body_fat_percent: string;
  initial_body_fat_kg: string;
  initial_subcutaneous_fat_percent: string;
  initial_subcutaneous_fat_kg: string;
  initial_visceral_fat: string;
  initial_muscle_mass: string;
  initial_body_age: string;
  initial_resting_metabolism: string;
  initial_neck: string;
  initial_chest: string;
  initial_tummy: string;
  initial_waist: string;
  initial_hip: string;
  initial_thigh: string;
  initial_arm: string;
  initial_measurement_notes: string;
}

export interface ClientFormSubmission {
  client: Record<string, any>;
  initialMeasurement?: Omit<BodyMeasurementInput, 'client_id'>;
}

function calcBmi(weightKg: number | null, heightCm: number | null) {
  if (!weightKg || !heightCm || heightCm <= 0) return null;
  const m = heightCm / 100;
  return Math.round((weightKg / (m * m)) * 10) / 10;
}

const emptyFormData: ClientFormData = {
  name: '',
  phone: '',
  email: '',
  address: '',
  date_of_birth: '',
  anniversary_date: '',
  height: '',
  weight: '',
  gender: '',
  skin_type: '',
  hair_type: '',
  goal: '',
  diet_preference: '',
  health_conditions: [],
  supplements: '',
  total_fees: '',
  total_receivables: '',
  notes: '',
  is_active: true,
  portal_access_enabled: false,
  service_start_date: '',
  service_duration_months: '',
  number_of_diet_charts: '',
  employee_id: '',
  pause_start_date: '',
  pause_duration_days: '',
  measurement_date: '',
  initial_body_fat_percent: '',
  initial_body_fat_kg: '',
  initial_subcutaneous_fat_percent: '',
  initial_subcutaneous_fat_kg: '',
  initial_visceral_fat: '',
  initial_muscle_mass: '',
  initial_body_age: '',
  initial_resting_metabolism: '',
  initial_neck: '',
  initial_chest: '',
  initial_tummy: '',
  initial_waist: '',
  initial_hip: '',
  initial_thigh: '',
  initial_arm: '',
  initial_measurement_notes: '',
};

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  client?: Client | null;
  onSubmit: (data: ClientFormSubmission) => Promise<void>;
  isLoading?: boolean;
}

export const ClientFormDialog = ({ open, onOpenChange, client, onSubmit, isLoading }: Props) => {
  const [formData, setFormData] = useState<ClientFormData>(emptyFormData);
  const [newCondition, setNewCondition] = useState('');
  const { data: activeEmployees = [] } = useActiveEmployees();
  const isEdit = !!client;

  useEffect(() => {
    if (client) {
      setFormData({
        name: client.name || '',
        phone: client.phone || '',
        email: client.email || '',
        address: client.address || '',
        date_of_birth: client.date_of_birth || '',
        anniversary_date: client.anniversary_date || '',
        height: client.height?.toString() || '',
        weight: client.weight?.toString() || '',
        gender: client.gender || '',
        skin_type: client.skin_type || '',
        hair_type: client.hair_type || '',
        goal: client.goal || '',
        diet_preference: client.diet_preference || '',
        health_conditions: client.health_conditions || [],
        supplements: (client as any).supplements || '',
        total_fees: client.total_fees?.toString() || '',
        total_receivables: client.total_receivables?.toString() || '',
        notes: client.notes || '',
        is_active: client.is_active ?? true,
        portal_access_enabled: client.portal_access_enabled ?? false,
        service_start_date: client.service_start_date || '',
        service_duration_months: client.service_duration_months?.toString() || '',
        number_of_diet_charts: (client as any).number_of_diet_charts?.toString() || '',
        employee_id: (client as any).employee_id || '',
        pause_start_date: (client as any).pause_start_date || '',
        pause_duration_days: (client as any).service_paused_days?.toString() || '',
        measurement_date: '',
        initial_body_fat_percent: '',
        initial_body_fat_kg: '',
        initial_subcutaneous_fat_percent: '',
        initial_subcutaneous_fat_kg: '',
        initial_waist: '',
        initial_hip: '',
        initial_chest: '',
        initial_thigh: '',
        initial_arm: '',
        initial_neck: '',
        initial_calf: '',
        initial_measurement_notes: '',
      });
    } else {
      setFormData(emptyFormData);
    }
  }, [client, open]);

  const addHealthCondition = () => {
    if (newCondition.trim() && !formData.health_conditions.includes(newCondition.trim())) {
      setFormData(prev => ({
        ...prev,
        health_conditions: [...prev.health_conditions, newCondition.trim()],
      }));
      setNewCondition('');
    }
  };

  // Auto-add health condition when input changes
  const handleHealthConditionChange = (value: string) => {
    setNewCondition(value);
    
    // If the input contains commas, split and add multiple conditions
    if (value.includes(',')) {
      const conditions = value.split(',').map(c => c.trim()).filter(c => c);
      const newConditions = conditions.filter(c => c && !formData.health_conditions.includes(c));
      
      if (newConditions.length > 0) {
        setFormData(prev => ({
          ...prev,
          health_conditions: [...prev.health_conditions, ...newConditions],
        }));
        setNewCondition('');
      }
    }
  };

  // Auto-add health condition on blur (when user clicks away)
  const handleHealthConditionBlur = () => {
    if (newCondition.trim() && !formData.health_conditions.includes(newCondition.trim())) {
      setFormData(prev => ({
        ...prev,
        health_conditions: [...prev.health_conditions, newCondition.trim()],
      }));
      setNewCondition('');
    }
  };

  const removeHealthCondition = (condition: string) => {
    setFormData(prev => ({
      ...prev,
      health_conditions: prev.health_conditions.filter(c => c !== condition),
    }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    const weight = formData.weight ? parseFloat(formData.weight) : null;
    const height = formData.height ? parseFloat(formData.height) : null;
    const bmi = calcBmi(weight, height);

    const initialMeasurement = !isEdit && (
      formData.weight ||
      formData.initial_body_fat_percent ||
      formData.initial_body_fat_kg ||
      formData.initial_subcutaneous_fat_percent ||
      formData.initial_subcutaneous_fat_kg ||
      formData.initial_visceral_fat ||
      formData.initial_muscle_mass ||
      formData.initial_body_age ||
      formData.initial_resting_metabolism ||
      formData.initial_neck ||
      formData.initial_chest ||
      formData.initial_tummy ||
      formData.initial_waist ||
      formData.initial_hip ||
      formData.initial_thigh ||
      formData.initial_arm ||
      formData.initial_measurement_notes.trim()
    ) ? {
      measurement_date: formData.measurement_date || new Date().toISOString().split('T')[0],
      weight,
      bmi,
      body_fat_percent: formData.initial_body_fat_percent ? parseFloat(formData.initial_body_fat_percent) : null,
      body_fat_kg: formData.initial_body_fat_kg ? parseFloat(formData.initial_body_fat_kg) : null,
      subcutaneous_fat_percent: formData.initial_subcutaneous_fat_percent ? parseFloat(formData.initial_subcutaneous_fat_percent) : null,
      subcutaneous_fat_kg: formData.initial_subcutaneous_fat_kg ? parseFloat(formData.initial_subcutaneous_fat_kg) : null,
      visceral_fat: formData.initial_visceral_fat ? parseFloat(formData.initial_visceral_fat) : null,
      muscle_mass: formData.initial_muscle_mass ? parseFloat(formData.initial_muscle_mass) : null,
      body_age: formData.initial_body_age ? parseFloat(formData.initial_body_age) : null,
      resting_metabolism: formData.initial_resting_metabolism ? parseFloat(formData.initial_resting_metabolism) : null,
      neck: formData.initial_neck ? parseFloat(formData.initial_neck) : null,
      chest: formData.initial_chest ? parseFloat(formData.initial_chest) : null,
      tummy: formData.initial_tummy ? parseFloat(formData.initial_tummy) : null,
      waist: formData.initial_waist ? parseFloat(formData.initial_waist) : null,
      hip: formData.initial_hip ? parseFloat(formData.initial_hip) : null,
      thigh: formData.initial_thigh ? parseFloat(formData.initial_thigh) : null,
      arm: formData.initial_arm ? parseFloat(formData.initial_arm) : null,
      notes: formData.initial_measurement_notes.trim() || null,
    } : undefined;
    
    await onSubmit({
      client: {
        name: formData.name.trim(),
        phone: formData.phone.trim() || null,
        email: formData.email.trim() || null,
        address: formData.address.trim() || null,
        date_of_birth: formData.date_of_birth || null,
        anniversary_date: formData.anniversary_date || null,
        height: formData.height ? parseFloat(formData.height) : null,
        weight: formData.weight ? parseFloat(formData.weight) : null,
        gender: formData.gender || null,
        skin_type: formData.skin_type || null,
        hair_type: formData.hair_type || null,
        goal: formData.goal || null,
        diet_preference: formData.diet_preference || null,
        health_conditions: formData.health_conditions.length > 0 ? formData.health_conditions : [],
        supplements: formData.supplements.trim() || null,
        total_fees: formData.total_fees ? parseFloat(formData.total_fees) : 0,
        total_receivables: formData.total_receivables ? parseFloat(formData.total_receivables) : 0,
        notes: formData.notes.trim() || null,
        is_active: formData.is_active,
        service_start_date: formData.service_start_date || null,
        service_duration_months: formData.service_duration_months ? parseInt(formData.service_duration_months) : null,
        number_of_diet_charts: formData.number_of_diet_charts ? parseInt(formData.number_of_diet_charts) : null,
        employee_id: formData.employee_id || null,
        pause_start_date: formData.pause_start_date || null,
        service_paused_days: formData.pause_duration_days ? parseInt(formData.pause_duration_days) : 0,
        pause_end_date: (formData.pause_start_date && formData.pause_duration_days)
          ? (() => { const d = new Date(formData.pause_start_date); d.setDate(d.getDate() + parseInt(formData.pause_duration_days)); return d.toISOString().split('T')[0]; })()
          : null,
      },
      initialMeasurement,
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{isEdit ? 'Edit Client' : 'Add New Client'}</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-6 mt-4">
          {/* Basic Info */}
          <div className="space-y-4">
            <h3 className="font-semibold text-sm text-muted-foreground uppercase tracking-wide">Basic Information</h3>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="name">Name *</Label>
                <Input
                  id="name"
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  placeholder="Enter client name"
                  required
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="phone">Phone</Label>
                <Input
                  id="phone"
                  value={formData.phone}
                  onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                  placeholder="Enter phone number"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="email">Email</Label>
                <Input
                  id="email"
                  type="email"
                  value={formData.email}
                  onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                  placeholder="Enter email address"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="address">Address</Label>
                <Input
                  id="address"
                  value={formData.address}
                  onChange={(e) => setFormData({ ...formData, address: e.target.value })}
                  placeholder="Enter address"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="dob">Date of Birth</Label>
                <Input
                  id="dob"
                  type="date"
                  value={formData.date_of_birth}
                  onChange={(e) => setFormData({ ...formData, date_of_birth: e.target.value })}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="anniversary">Anniversary Date</Label>
                <Input
                  id="anniversary"
                  type="date"
                  value={formData.anniversary_date}
                  onChange={(e) => setFormData({ ...formData, anniversary_date: e.target.value })}
                />
              </div>
            </div>
          </div>

          {/* KYC Data for Diet Plan */}
          <div className="space-y-4">
            <h3 className="font-semibold text-sm text-muted-foreground uppercase tracking-wide">Health & Diet Profile</h3>
            <div className="grid grid-cols-3 gap-4">
              <div className="space-y-2">
                <Label htmlFor="height">Height (cm)</Label>
                <Input
                  id="height"
                  type="number"
                  step="0.01"
                  value={formData.height}
                  onChange={(e) => setFormData({ ...formData, height: e.target.value })}
                  placeholder="e.g., 170"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="weight">Weight (kg)</Label>
                <Input
                  id="weight"
                  type="number"
                  value={formData.weight}
                  onChange={(e) => setFormData({ ...formData, weight: e.target.value })}
                  placeholder="e.g., 65"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="gender">Gender</Label>
                <Select value={formData.gender} onValueChange={(v) => setFormData({ ...formData, gender: v })}>
                  <SelectTrigger>
                    <SelectValue placeholder="Select gender" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="male">Male</SelectItem>
                    <SelectItem value="female">Female</SelectItem>
                    <SelectItem value="other">Other</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="skin_type">Skin Type</Label>
                <Select value={formData.skin_type} onValueChange={(v) => setFormData({ ...formData, skin_type: v })}>
                  <SelectTrigger>
                    <SelectValue placeholder="Select skin type" />
                  </SelectTrigger>
                  <SelectContent>
                    {skinTypes.map(type => (
                      <SelectItem key={type} value={type}>{type}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="hair_type">Hair Type</Label>
                <Select value={formData.hair_type} onValueChange={(v) => setFormData({ ...formData, hair_type: v })}>
                  <SelectTrigger>
                    <SelectValue placeholder="Select hair type" />
                  </SelectTrigger>
                  <SelectContent>
                    {hairTypes.map(type => (
                      <SelectItem key={type} value={type}>{type}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="goal">Health Goal - program names</Label>
                <Select value={formData.goal} onValueChange={(v) => setFormData({ ...formData, goal: v })}>
                  <SelectTrigger>
                    <SelectValue placeholder="Select program" />
                  </SelectTrigger>
                  <SelectContent>
                    {goals.map(g => (
                      <SelectItem key={g.value} value={g.value}>{g.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="diet_preference">Diet Preference</Label>
                <Select value={formData.diet_preference} onValueChange={(v) => setFormData({ ...formData, diet_preference: v })}>
                  <SelectTrigger>
                    <SelectValue placeholder="Select diet preference" />
                  </SelectTrigger>
                  <SelectContent>
                    {dietPreferences.map(d => (
                      <SelectItem key={d.value} value={d.value}>{d.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-2">
              <Label>Health Conditions</Label>
              <div className="flex gap-2">
                <Input
                  value={newCondition}
                  onChange={(e) => handleHealthConditionChange(e.target.value)}
                  onBlur={handleHealthConditionBlur}
                  placeholder="Add health condition (use comma to add multiple)"
                  onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), addHealthCondition())}
                />
                <Button type="button" variant="outline" onClick={addHealthCondition}>
                  <Plus className="h-4 w-4" />
                </Button>
              </div>
              {formData.health_conditions.length > 0 && (
                <div className="flex flex-wrap gap-2 mt-2">
                  {formData.health_conditions.map((condition) => (
                    <Badge key={condition} variant="secondary" className="flex items-center gap-1">
                      {condition}
                      <X className="h-3 w-3 cursor-pointer" onClick={() => removeHealthCondition(condition)} />
                    </Badge>
                  ))}
                </div>
              )}
              <p className="text-xs text-muted-foreground">
                Type health conditions and press Enter, add comma for multiple conditions, or click away to auto-save
              </p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="supplements">Suggested Supplements</Label>
              <Textarea
                id="supplements"
                value={formData.supplements}
                onChange={(e) => setFormData({ ...formData, supplements: e.target.value })}
                placeholder="Enter suggested supplements for this client (e.g., Vitamin D 1000 IU daily, Omega-3 1000mg twice daily, Probiotics 1 capsule daily)"
                rows={3}
                className="resize-none"
              />
              <p className="text-xs text-muted-foreground">List any recommended supplements with dosage instructions</p>
            </div>
          </div>

          {/* Service Details */}
          <div className="space-y-4">
            <h3 className="font-semibold text-sm text-muted-foreground uppercase tracking-wide">Service Details</h3>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="service_start_date">Service Start Date</Label>
                <Input
                  id="service_start_date"
                  type="date"
                  value={formData.service_start_date}
                  onChange={(e) => setFormData({ ...formData, service_start_date: e.target.value })}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="service_duration_months">Service Duration (Months)</Label>
                <Select
                  value={formData.service_duration_months}
                  onValueChange={(v) => setFormData({ ...formData, service_duration_months: v })}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Select duration" />
                  </SelectTrigger>
                  <SelectContent>
                    {Array.from({ length: 12 }, (_, i) => i + 1).map(m => (
                      <SelectItem key={m} value={m.toString()}>{m} {m === 1 ? 'month' : 'months'}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="number_of_diet_charts">No. of Diet Charts</Label>
                <Select
                  value={formData.number_of_diet_charts}
                  onValueChange={(v) => setFormData({ ...formData, number_of_diet_charts: v })}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Select number" />
                  </SelectTrigger>
                  <SelectContent>
                    {[1, 2, 3, 4, 5, 6, 8, 10, 12, 16, 20, 24, 36, 48].map(n => (
                      <SelectItem key={n} value={n.toString()}>{n} {n === 1 ? 'chart' : 'charts'}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="grid grid-cols-1 gap-4">
              <div className="space-y-2">
                <Label htmlFor="employee_id">Assign to Employee</Label>
                <Select
                  value={formData.employee_id}
                  onValueChange={(v) => setFormData({ ...formData, employee_id: v })}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Select employee" />
                  </SelectTrigger>
                  <SelectContent>
                    {activeEmployees.map(emp => (
                      <SelectItem key={emp.id} value={emp.id}>{emp.name} — {emp.role}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          </div>

          {/* Service Pause */}
          <div className="space-y-4">
            <div>
              <h3 className="font-semibold text-sm text-muted-foreground uppercase tracking-wide">Service Pause</h3>
              <p className="text-xs text-muted-foreground mt-1">Pause the client's service for a duration. The renewal date will automatically extend by the pause duration.</p>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="pause_start_date">Pause Start Date</Label>
                <Input
                  id="pause_start_date"
                  type="date"
                  value={formData.pause_start_date}
                  onChange={(e) => setFormData({ ...formData, pause_start_date: e.target.value })}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="pause_duration_days">Pause Duration (Days)</Label>
                <Input
                  id="pause_duration_days"
                  type="number"
                  min="0"
                  value={formData.pause_duration_days}
                  onChange={(e) => setFormData({ ...formData, pause_duration_days: e.target.value })}
                  placeholder="e.g., 7"
                />
              </div>
            </div>
            {(() => {
              const startStr = formData.service_start_date;
              const months = parseInt(formData.service_duration_months || '0');
              const pauseDays = parseInt(formData.pause_duration_days || '0') || 0;
              if (!startStr || !months) {
                return (
                  <p className="text-xs text-muted-foreground">Set Service Start Date and Duration to see the renewal date.</p>
                );
              }
              const original = new Date(startStr);
              original.setMonth(original.getMonth() + months);
              const extended = new Date(original);
              extended.setDate(extended.getDate() + pauseDays);
              const fmt = (d: Date) => d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
              return (
                <div className="rounded-md border bg-muted/40 p-3 text-sm space-y-1">
                  <div className="flex justify-between"><span className="text-muted-foreground">Original Renewal Date:</span><span className="font-medium">{fmt(original)}</span></div>
                  <div className="flex justify-between"><span className="text-muted-foreground">Pause Duration:</span><span className="font-medium">{pauseDays} day{pauseDays === 1 ? '' : 's'}</span></div>
                  <div className="flex justify-between"><span className="text-muted-foreground">Extended Renewal Date:</span><span className="font-semibold text-primary">{fmt(extended)}</span></div>
                  {formData.pause_start_date && pauseDays > 0 && (() => {
                    const pe = new Date(formData.pause_start_date);
                    pe.setDate(pe.getDate() + pauseDays);
                    return (
                      <div className="flex justify-between"><span className="text-muted-foreground">Pause Ends:</span><span className="font-medium">{fmt(pe)}</span></div>
                    );
                  })()}
                </div>
              );
            })()}
          </div>

          {!isEdit && (
            <div className="space-y-4">
              <div>
                <h3 className="font-semibold text-sm text-muted-foreground uppercase tracking-wide">Initial Body Measurements</h3>
                <p className="text-xs text-muted-foreground mt-1">Optional onboarding values. Leave blank to create the client without a measurement entry.</p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="measurement_date">Measurement Date</Label>
                <Input id="measurement_date" type="date" value={formData.measurement_date} onChange={(e) => setFormData({ ...formData, measurement_date: e.target.value })} className="max-w-xs" />
              </div>
              
              {/* BCA Parameters */}
              <div>
                <h4 className="font-medium text-sm text-muted-foreground uppercase tracking-wide mb-3">BCA Parameters</h4>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="weight">Weight (kg)</Label>
                    <Input id="weight" type="number" step="0.01" min="0" value={formData.weight} onChange={(e) => setFormData({ ...formData, weight: e.target.value })} placeholder="e.g., 72.4" />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="initial_body_fat_percent">Body Fat %</Label>
                    <Input id="initial_body_fat_percent" type="number" step="0.01" min="0" value={formData.initial_body_fat_percent} onChange={(e) => setFormData({ ...formData, initial_body_fat_percent: e.target.value })} placeholder="e.g., 28.5" />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="initial_body_fat_kg">Body Fat (kg)</Label>
                    <Input id="initial_body_fat_kg" type="number" step="0.01" min="0" value={formData.initial_body_fat_kg} onChange={(e) => setFormData({ ...formData, initial_body_fat_kg: e.target.value })} placeholder="e.g., 20.6" />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="initial_subcutaneous_fat_percent">Subcutaneous Fat %</Label>
                    <Input id="initial_subcutaneous_fat_percent" type="number" step="0.01" min="0" value={formData.initial_subcutaneous_fat_percent} onChange={(e) => setFormData({ ...formData, initial_subcutaneous_fat_percent: e.target.value })} placeholder="e.g., 24.2" />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="initial_subcutaneous_fat_kg">Subcutaneous Fat (kg)</Label>
                    <Input id="initial_subcutaneous_fat_kg" type="number" step="0.01" min="0" value={formData.initial_subcutaneous_fat_kg} onChange={(e) => setFormData({ ...formData, initial_subcutaneous_fat_kg: e.target.value })} placeholder="e.g., 17.5" />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="initial_visceral_fat">VF (Visceral Fat)</Label>
                    <Input id="initial_visceral_fat" type="number" step="0.01" min="0" value={formData.initial_visceral_fat} onChange={(e) => setFormData({ ...formData, initial_visceral_fat: e.target.value })} placeholder="e.g., 12" />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="initial_muscle_mass">Muscle Mass</Label>
                    <Input id="initial_muscle_mass" type="number" step="0.01" min="0" value={formData.initial_muscle_mass} onChange={(e) => setFormData({ ...formData, initial_muscle_mass: e.target.value })} placeholder="e.g., 35.2" />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="initial_body_age">Body Age</Label>
                    <Input id="initial_body_age" type="number" step="1" min="0" value={formData.initial_body_age} onChange={(e) => setFormData({ ...formData, initial_body_age: e.target.value })} placeholder="e.g., 32" />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="initial_resting_metabolism">RM (Resting Metabolism)</Label>
                    <Input id="initial_resting_metabolism" type="number" step="1" min="0" value={formData.initial_resting_metabolism} onChange={(e) => setFormData({ ...formData, initial_resting_metabolism: e.target.value })} placeholder="e.g., 1650" />
                  </div>
                  <div className="space-y-2">
                    <Label>BMI</Label>
                    <div className="flex h-9 items-center rounded-md border bg-muted px-3 text-sm text-muted-foreground">
                      {calcBmi(
                        formData.weight ? parseFloat(formData.weight) : null,
                        formData.height ? parseFloat(formData.height) : null,
                      ) ?? (formData.height ? '—' : 'Enter height above')}
                    </div>
                  </div>
                </div>
              </div>

              {/* Measurements */}
              <div>
                <h4 className="font-medium text-sm text-muted-foreground uppercase tracking-wide mb-3">Measurements</h4>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="space-y-2"><Label htmlFor="initial_neck">Neck</Label><Input id="initial_neck" type="number" step="0.01" min="0" value={formData.initial_neck} onChange={(e) => setFormData({ ...formData, initial_neck: e.target.value })} placeholder="e.g., 14" /></div>
                  <div className="space-y-2"><Label htmlFor="initial_chest">Chest</Label><Input id="initial_chest" type="number" step="0.01" min="0" value={formData.initial_chest} onChange={(e) => setFormData({ ...formData, initial_chest: e.target.value })} placeholder="e.g., 38" /></div>
                  <div className="space-y-2"><Label htmlFor="initial_tummy">Tummy</Label><Input id="initial_tummy" type="number" step="0.01" min="0" value={formData.initial_tummy} onChange={(e) => setFormData({ ...formData, initial_tummy: e.target.value })} placeholder="e.g., 32" /></div>
                  <div className="space-y-2"><Label htmlFor="initial_waist">Waist</Label><Input id="initial_waist" type="number" step="0.01" min="0" value={formData.initial_waist} onChange={(e) => setFormData({ ...formData, initial_waist: e.target.value })} placeholder="e.g., 34" /></div>
                  <div className="space-y-2"><Label htmlFor="initial_hip">Hip</Label><Input id="initial_hip" type="number" step="0.01" min="0" value={formData.initial_hip} onChange={(e) => setFormData({ ...formData, initial_hip: e.target.value })} placeholder="e.g., 40" /></div>
                  <div className="space-y-2"><Label htmlFor="initial_thigh">Thigh</Label><Input id="initial_thigh" type="number" step="0.01" min="0" value={formData.initial_thigh} onChange={(e) => setFormData({ ...formData, initial_thigh: e.target.value })} placeholder="e.g., 22" /></div>
                  <div className="space-y-2"><Label htmlFor="initial_arm">Arm</Label><Input id="initial_arm" type="number" step="0.01" min="0" value={formData.initial_arm} onChange={(e) => setFormData({ ...formData, initial_arm: e.target.value })} placeholder="e.g., 12.5" /></div>
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="initial_measurement_notes">Measurement Notes</Label>
                <Textarea id="initial_measurement_notes" value={formData.initial_measurement_notes} onChange={(e) => setFormData({ ...formData, initial_measurement_notes: e.target.value })} rows={3} placeholder="Optional notes for the first measurement record" />
              </div>
            </div>
          )}

          {/* Billing */}
          <div className="space-y-4">
            <h3 className="font-semibold text-sm text-muted-foreground uppercase tracking-wide">Billing</h3>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="total_fees">Total Fees (₹)</Label>
                <Input
                  id="total_fees"
                  type="number"
                  step="0.01"
                  value={formData.total_fees}
                  onChange={(e) => setFormData({ ...formData, total_fees: e.target.value })}
                  placeholder="e.g., 5000"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="total_receivables">Balance Receivable (₹)</Label>
                <Input
                  id="total_receivables"
                  type="number"
                  step="0.01"
                  value={formData.total_receivables}
                  onChange={(e) => setFormData({ ...formData, total_receivables: e.target.value })}
                  placeholder="e.g., 2000"
                />
              </div>
            </div>
          </div>

          {/* Notes & Status */}
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="notes">Notes</Label>
              <Textarea
                id="notes"
                value={formData.notes}
                onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                placeholder="Additional notes about the client"
                rows={3}
              />
            </div>
            <div className="flex items-center space-x-2">
              <Switch
                id="active"
                checked={formData.is_active}
                onCheckedChange={(checked) => setFormData({ ...formData, is_active: checked })}
              />
              <Label htmlFor="active">Active Client</Label>
            </div>
            <div className="flex items-center space-x-2">
              <Switch
                id="portal_access"
                checked={formData.portal_access_enabled}
                onCheckedChange={(checked) => setFormData({ ...formData, portal_access_enabled: checked })}
              />
              <Label htmlFor="portal_access">Enable Portal Access</Label>
              <span className="text-xs text-muted-foreground">(Allow client to log in to their portal)</span>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-4 border-t">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={isLoading || !formData.name.trim()}>
              {isLoading ? (isEdit ? 'Updating...' : 'Adding...') : (isEdit ? 'Update Client' : 'Add Client')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
};
